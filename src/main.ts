import * as THREE from 'three';
import { Engine } from './core/Engine.ts';
import { EventBus } from './core/EventBus.ts';
import { CameraLookController } from './interactions/CameraLookController.ts';
import { CockpitControls } from './interactions/CockpitControls.ts';
import { InteractionHUD } from './interactions/InteractionHUD.ts';
import { LobbyManager } from './lobby/LobbyManager.ts';
import { SpotifyAuth } from './music/SpotifyAuth.ts';
import { SpotifyPlayer } from './music/SpotifyPlayer.ts';
import { SpotifyUI } from './music/SpotifyUI.ts';
import { NetworkManager } from './network/NetworkManager.ts';
import { SyncController } from './network/SyncController.ts';
import { CAR_COLORS, createInitialMusicState } from './shared/constants.ts';
import { CockpitBuilder } from './vehicle/CockpitBuilder.ts';
import { SeatManager } from './vehicle/SeatManager.ts';
import { VehicleController } from './vehicle/VehicleController.ts';
import { AmbientAudio } from './world/AmbientAudio.ts';
import { NightAtmosphere } from './world/NightAtmosphere.ts';
import { RestStopManager } from './world/RestStopManager.ts';
import { RoadSpline } from './world/RoadSpline.ts';
import { SCENIC_START_S } from './world/RouteDirector.ts';
import { ShowcaseCar } from './world/ShowcaseCar.ts';
import { TrafficManager } from './world/TrafficManager.ts';
import { WeatherSystem } from './world/WeatherSystem.ts';
import { WorldBuilder } from './world/WorldBuilder.ts';

/**
 * Uygulama orkestratörü:
 * Gerçek 3D dünya uzayı spline'ı (slowroads.io mimarisi) üzerinde
 * 5 ana modülü (lobby, network, world, vehicle, interactions) birbirine bağlar.
 */
async function bootstrap(): Promise<void> {
  const spotifyAuth = new SpotifyAuth();
  const authInit = await spotifyAuth.init();
  if (authInit === 'popup_done') {
    return;
  }

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const lobbyRoot = document.getElementById('lobby-root') as HTMLElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;
  const spotifyRoot = document.getElementById('spotify-root') as HTMLElement;

  const bus = new EventBus();
  const engine = new Engine(canvas);

  // 1. World modülü (sabit 3D dünya uzayı yolu, çok katmanlı gece şehri, trafik hitbox ve mola cepleri)
  const spline = new RoadSpline(900);
  const environment = new NightAtmosphere(engine.scene, engine.renderer);
  const world = new WorldBuilder(engine.scene, spline);
  const traffic = new TrafficManager(engine.scene, spline);
  const weather = new WeatherSystem(engine.scene);
  const restStops = new RestStopManager(world, bus);
  const showcaseCar = new ShowcaseCar(engine.scene, CAR_COLORS[0].hex);
  const ambientAudio = new AmbientAudio();
  world.setWetAsphalt(weather.raining);

  // Lobi aracını gerçek 3D yolun üzerine konumlandır (sağ-orta negatif alanda çarpıcı 3/4 açılış açısı)
  const lobbyRoadSample = spline.sampleAt(18);
  const lobbyCarPos = lobbyRoadSample.position.clone().addScaledVector(lobbyRoadSample.right, 1.45);
  showcaseCar.group.position.copy(lobbyCarPos);
  // 45° klasik otomotiv 3/4 ön-sol showroom açısı (hem krom panjur/farlar hem 10 kollu jantlar ve yan profil görünür)
  showcaseCar.group.rotation.y = lobbyRoadSample.yaw + 0.46;

  // 2. Network & Spotify CarPlay modülü
  const network = new NetworkManager(bus);
  const sync = new SyncController(network);
  const spotifyPlayer = new SpotifyPlayer(spotifyAuth);
  spotifyPlayer.setServerClock(() => network.getServerNowMs());

  // 3. Vehicle modülü (gerçek 3D Ackermann fiziği + manuel 5+N şanzıman + kokpit + sürücü elleri)
  const vehicleController = new VehicleController();
  const cockpitBuilder = new CockpitBuilder(engine.scene);
  vehicleController.setOnShiftFeedback(() => {
    ambientAudio.playClick();
    cockpitBuilder.triggerHandAction('shift');
  });
  cockpitBuilder.setOnWiperStroke(() => ambientAudio.playWiperSwoosh());
  const seatManager = new SeatManager(cockpitBuilder.root, engine.camera);

  // 4. Interactions modülü (Fare = serbest kamera, klavye = araç etkileşimleri)
  const toggleRain = (): boolean => {
    const next = !weather.raining;
    weather.setRaining(next);
    world.setWetAsphalt(next);
    ambientAudio.playClick();
    hud.setRainState(next);
    return next;
  };

  const toggleMute = (): boolean => {
    const muted = ambientAudio.toggleMute();
    hud.setVolumeState(ambientAudio.volume, muted);
    return muted;
  };

  const setMasterVolume = (volume: number): void => {
    ambientAudio.setVolume(volume);
    hud.setVolumeState(ambientAudio.volume, ambientAudio.muted);
  };

  let perfMode = true;
  try {
    const saved = window.localStorage.getItem('chilldrive_perf_mode');
    perfMode = saved === null ? true : saved === '1';
  } catch {
    perfMode = true;
  }
  const applyPerformanceMode = (enabled: boolean): void => {
    perfMode = enabled;
    engine.setPerformanceMode(enabled);
    cockpitBuilder.setPerformanceMode(enabled);
    world.setPerformanceMode(enabled);
    environment.setPerformanceMode(enabled);
    try {
      window.localStorage.setItem('chilldrive_perf_mode', enabled ? '1' : '0');
    } catch {
      // Depolama kapalıysa yoksay
    }
  };
  applyPerformanceMode(perfMode);

  const togglePerformanceMode = (): boolean => {
    applyPerformanceMode(!perfMode);
    ambientAudio.playClick();
    hud.setPerformanceModeState(perfMode);
    return perfMode;
  };

  let inSession = false;
  let bumpSoundCooldown = 0;

  const openPauseMenu = (): void => {
    if (!inSession || hud.isRestStopPanelOpen || spotifyUI.isOpen) return;
    cameraLook.setEnabled(false);
    hud.setPauseMenuOpen(true);
  };

  const resumeFromPauseMenu = (): void => {
    if (!inSession) return;
    hud.setPauseMenuOpen(false);
    cameraLook.setEnabled(true);
    cameraLook.requestPointerLock();
  };

  const leaveSessionToLobby = (): void => {
    inSession = false;
    localGlassesActive = false;
    cockpitControls.setSunglassesOverlayVisible(false);
    if (sunGlareOverlay) sunGlareOverlay.style.opacity = '0';
    vehicleController.setControlsLocked(false);
    spotifyUI.setOpen(false);
    void spotifyPlayer.syncWithRoomMusic(createInitialMusicState(), true);
    cameraLook.setEnabled(false);
    hud.hide();
    network.leaveSession();
    cockpitBuilder.root.visible = false;
    showcaseCar.setVisible(true);
    engine.camera.position.copy(lobbyCamBase);
    engine.camera.lookAt(lobbyLookTarget);
    lobbyManager.show();
  };

  const spotifyUI = new SpotifyUI(spotifyRoot, spotifyAuth, spotifyPlayer, network, {
    onOpenChange: (open) => {
      if (open) {
        hud.setPauseMenuOpen(false);
        cameraLook.setEnabled(false);
      } else if (inSession && !hud.isRestStopPanelOpen && !hud.isPauseMenuOpen) {
        cameraLook.setEnabled(true);
      }
    },
    onNotice: (message) => {
      hud.showSeatNotice(message);
    },
  });

  const hud = new InteractionHUD(hudRoot, bus, network, {
    onSummonRestStop: () => restStops.summonRestStopNow(vehicleController.telemetry.roadS),
    onEnterRestStop: () => restStops.enterRestStop(),
    onLeaveRestStop: () => restStops.leaveRestStop(vehicleController.telemetry.roadS),
    onToggleRain: toggleRain,
    onToggleMute: toggleMute,
    onVolumeChange: setMasterVolume,
    onTogglePerformanceMode: togglePerformanceMode,
    onOpenSpotify: () => spotifyUI.toggle(),
    onResumeFromPause: resumeFromPauseMenu,
    onLeaveSession: leaveSessionToLobby,
  });
  hud.setVolumeState(ambientAudio.volume, ambientAudio.muted);
  hud.setPerformanceModeState(perfMode);

  // Doğrudan fare tıklamasıyla kokpit etkileşimi (far, silecek, ayna, cam, gözlük, CarPlay parça)
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const tryCockpitClickInteract = (
    clientX: number,
    clientY: number,
    pointerLocked: boolean,
  ): boolean => {
    if (!inSession || !network.state || !network.localPlayerId) return false;
    if (pointerLocked) {
      pointerNdc.set(0, 0);
    } else {
      const rect = canvas.getBoundingClientRect();
      pointerNdc.set(
        ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
      );
    }

    raycaster.setFromCamera(pointerNdc, engine.camera);
    const hits = raycaster.intersectObjects(cockpitBuilder.root.children, true);
    for (const hit of hits) {
      if (hit.distance > 1.8) break;
      let node: THREE.Object3D | null = hit.object;
      let actionTag: string | undefined;
      while (node && node !== cockpitBuilder.root) {
        if (typeof node.userData?.interactAction === 'string') {
          actionTag = node.userData.interactAction;
          break;
        }
        node = node.parent;
      }
      if (!actionTag) continue;

      if (actionTag === 'next_track') {
        if (network.state.music?.current) {
          network.nextMusicTrack();
          cockpitBuilder.triggerHandAction('track');
          ambientAudio.playClick();
        } else {
          spotifyUI.setOpen(true);
        }
        return true;
      }
      if (actionTag === 'cycle_headlights' && network.isDriver) {
        bus.emit('interaction:action', { action: { type: 'cycle_headlights' } });
        return true;
      }
      if (actionTag === 'toggle_wipers' && network.isDriver) {
        bus.emit('interaction:action', { action: { type: 'toggle_wipers' } });
        return true;
      }
      if (actionTag === 'toggle_sunglasses') {
        bus.emit('interaction:action', {
          action: { type: 'toggle_sunglasses', playerId: network.localPlayerId },
        });
        return true;
      }
      if (actionTag === 'toggle_window' && network.localSeat && network.localSeat !== 'rear-center') {
        bus.emit('interaction:action', {
          action: { type: 'toggle_window', seat: network.localSeat },
        });
        return true;
      }
      if (actionTag === 'adjust_mirror' && network.isDriver) {
        const nextAngle = network.state.cockpit.mirrorAngleX > 0.05 ? -0.1 : 0.1;
        bus.emit('interaction:action', {
          action: { type: 'adjust_mirror', angleX: nextAngle, angleY: 0 },
        });
        ambientAudio.playClick();
        return true;
      }
    }
    return false;
  };

  const cameraLook = new CameraLookController(
    canvas,
    (locked, userInitiatedExit) => {
      hud.setPointerLocked(locked);
      if (userInitiatedExit && inSession && !hud.isRestStopPanelOpen && !spotifyUI.isOpen) {
        if (hud.isHelpDrawerOpen) {
          hud.toggleMinimalMode();
        } else {
          openPauseMenu();
        }
      }
    },
    tryCockpitClickInteract,
  );

  const sunGlareOverlay = document.getElementById('sun-glare-overlay');
  let localGlassesActive = false;
  let lastGlareOpacity = '';
  let lastGlareX = '';
  let lastGlareY = '';

  const cockpitControls = new CockpitControls(bus, network, {
    onShiftUp: () => {
      vehicleController.shiftUp();
    },
    onShiftDown: () => {
      vehicleController.shiftDown();
    },
    onSetGear: (gear) => {
      vehicleController.setManualGear(gear);
    },
    onNextTrack: () => {
      if (network.state?.music?.current) {
        network.nextMusicTrack();
      } else {
        cockpitBuilder.dashboardDisplay.nextTrack();
      }
      cockpitBuilder.triggerHandAction('track');
      ambientAudio.playClick();
    },
    onToggleCruise: () => {
      vehicleController.toggleCruiseControl();
      ambientAudio.playClick();
    },
    onToggleRain: () => {
      toggleRain();
    },
    onToggleMute: () => {
      toggleMute();
    },
    onToggleHudVisibility: () => {
      hud.toggleMinimalMode();
    },
    onSunglassesToggleVisual: (wearing) => {
      // Sağ el gözlüğü cepten çıkarıp göze takar; göz hizasına geldiğinde çerçeveli lens aktif olur!
      cockpitBuilder.triggerHandAction(wearing ? 'sunglasses_on' : 'sunglasses_off');
    },
  });

  cockpitBuilder.setOnSunglassesOverlaySync((wearing) => {
    localGlassesActive = wearing;
    cockpitControls.setSunglassesOverlayVisible(wearing);
  });

  // 5. Lobby modülü
  const lobbyManager = new LobbyManager(lobbyRoot, bus, ambientAudio.volume);

  // Lobi arka plan kamerası — aracı sağ-üst açık sahneye oturtan 3/4 showroom kadrajı (alt kartla çakışmaz)
  const lobbyCamBase = lobbyRoadSample.position
    .clone()
    .addScaledVector(lobbyRoadSample.right, -0.85)
    .add(new THREE.Vector3(0, 1.62, 6.25));
  const lobbyLookTarget = lobbyCarPos.clone().add(new THREE.Vector3(-0.95, 0.05, 0.1));
  engine.camera.position.copy(lobbyCamBase);
  engine.camera.lookAt(lobbyLookTarget);

  const carWorldPosTmp = new THREE.Vector3();

  // --- Modüller arası olay bağlantıları ---
  bus.on('lobby:previewColor', ({ hex }) => {
    showcaseCar.setColor(hex);
  });

  bus.on('audio:volume', ({ volume }) => {
    setMasterVolume(volume);
  });

  bus.on('lobby:start', ({ config }) => {
    ambientAudio.unlock();
    spotifyPlayer.unlockAudioElement();
    network.startSession(config);
  });

  bus.on('lobby:join', ({ roomCode, playerName, preferredSeat }) => {
    ambientAudio.unlock();
    spotifyPlayer.unlockAudioElement();
    network.joinSession(roomCode, playerName, preferredSeat);
  });

  bus.on('network:joined', ({ state }) => {
    inSession = true;
    showcaseCar.setVisible(false);
    cockpitBuilder.root.visible = true;
    traffic.setSeed(state.trafficSeed);

    const qsStartRaw = new URLSearchParams(window.location.search).get('startS');
    const qsStartS = qsStartRaw !== null ? Number(qsStartRaw) : NaN;
    const startS =
      Number.isFinite(qsStartS) && qsStartS >= 0
        ? qsStartS
        : state.config.startZone === 'scenic'
          ? SCENIC_START_S
          : 16;
    const transmission = state.config.transmission || 'manual';
    vehicleController.configure(state.config.speedProfile, spline, transmission, startS);

    // Çok oyunculu odaya yolcu olarak (veya yoldayken) katılıyorsan doğrudan sürücünün gerçek konumuna otur!
    if (!network.isSolo && !network.isDriver && state.vehicle.roadS > 0) {
      vehicleController.snapToRemoteTelemetry(state.vehicle);
    }

    // Çok oyunculuda adres çubuğuna oda kodunu yaz (linki doğrudan paylaşmak çok kolay!)
    if (!network.isSolo && state.roomCode && state.roomCode !== 'SOLO') {
      const shareUrl = new URL(window.location.href);
      shareUrl.searchParams.set('room', state.roomCode);
      window.history.replaceState(null, '', shareUrl.toString());
    }

    cockpitBuilder.build(state.config.carColor, state.config.steeringSide);
    cameraLook.recenter();
    cameraLook.setEnabled(true);

    const activeStartS = vehicleController.telemetry.roadS;
    const startZone = world.getZoneAt(activeStartS);
    carWorldPosTmp.set(
      vehicleController.telemetry.worldX,
      vehicleController.telemetry.worldY,
      vehicleController.telemetry.worldZ,
    );
    world.prewarmAround(activeStartS, carWorldPosTmp);

    // Başlangıçta temiz mor alacakaranlık görüşü (kullanıcı V ile yağmuru açıp kapatabilir)
    weather.setRaining(false);
    world.setWetAsphalt(true);
    hud.setRainState(false);

    const qsHourRaw = new URLSearchParams(window.location.search).get('hour');
    const qsHour = qsHourRaw !== null ? Number(qsHourRaw) : NaN;
    if (Number.isFinite(qsHour) && qsHour >= 0 && qsHour <= 24) {
      state.nightHour = qsHour % 24;
    }

    environment.setNightHour(state.nightHour);
    environment.setRouteAtmosphere(startZone.natureFactor);
    seatManager.setSessionContext(state.config.steeringSide, network.isSolo);
    if (network.localSeat) {
      seatManager.setLocalSeat(network.localSeat);
      cockpitBuilder.setLocalSeatContext(network.localSeat, network.isDriver);
    }
    seatManager.syncPlayers(state.players, network.localPlayerId);
    cockpitControls.applyCockpitVisuals(state.cockpit);
    hud.show();
    if (spotifyAuth.isAuthenticated) {
      void spotifyPlayer.ensureConnected();
    }
    if (state.music) {
      void spotifyPlayer.syncWithRoomMusic(state.music, true);
      spotifyUI.refresh();
    }
    if (!network.isSolo && network.isDriver) {
      const link = network.getInviteLink();
      if (link) hud.showInviteToast(link, state.roomCode);
    }
  });

  bus.on('network:state', ({ state }) => {
    if (network.localSeat) {
      seatManager.setLocalSeat(network.localSeat);
      cockpitBuilder.setLocalSeatContext(network.localSeat, network.isDriver);
    }
    seatManager.syncPlayers(state.players, network.localPlayerId);
    hud.refreshRoomState();
  });

  bus.on('network:vehicle', ({ telemetry }) => {
    vehicleController.applyRemoteTelemetry(telemetry);
  });

  bus.on('network:cockpit', ({ cockpit }) => {
    cockpitControls.applyCockpitVisuals(cockpit);
  });

  bus.on('network:music', ({ music }) => {
    void spotifyPlayer.syncWithRoomMusic(music);
    spotifyUI.refresh();
  });

  bus.on('network:pose', ({ playerId, headYaw, headPitch }) => {
    seatManager.updateAvatarPose(playerId, headYaw, headPitch);
  });

  bus.on('network:nightHour', ({ nightHour }) => {
    environment.setNightHour(nightHour);
    hud.updateClockSliderOnly(nightHour);
  });

  bus.on('network:driverTransferRequest', ({ requesterId, requesterName }) => {
    hud.showDriverTransferRequest(requesterId, requesterName);
  });

  bus.on('network:seatNotice', ({ message }) => {
    hud.showSeatNotice(message);
  });

  bus.on('interaction:action', ({ action }) => {
    if (action.type === 'toggle_window') {
      const currentlyOpen = Boolean(network.state?.cockpit.windowsOpen[action.seat]);
      ambientAudio.playWindowSlide(!currentlyOpen);
    } else if (action.type === 'toggle_lean_out') {
      const seat = network.localSeat;
      if (seat && network.state && !network.state.cockpit.windowsOpen[seat]) {
        ambientAudio.playWindowSlide(true);
      }
    } else if (action.type === 'toggle_wipers') {
      cockpitBuilder.triggerHandAction('wiper');
      ambientAudio.playClick();
    } else if (action.type === 'cycle_headlights') {
      cockpitBuilder.triggerHandAction('headlight');
      ambientAudio.playClick();
    } else if (action.type === 'adjust_mirror') {
      cockpitBuilder.triggerHandAction('mirror');
    } else if (action.type !== 'flash_highbeam' && action.type !== 'toggle_sunglasses') {
      ambientAudio.playClick();
    }
    network.sendInteraction(action);
  });

  bus.on('reststop:status', ({ status }) => {
    hud.setRestStopStatus(status);
  });

  bus.on('reststop:openPanel', () => {
    vehicleController.setControlsLocked(true);
    cameraLook.setEnabled(false);
    hud.setRestStopPanelOpen(true);
  });

  bus.on('reststop:closePanel', () => {
    vehicleController.setControlsLocked(false);
    cameraLook.setEnabled(true);
    hud.setRestStopPanelOpen(false);
  });

  bus.on('reststop:changeSeat', ({ targetSeat }) => {
    network.requestSeatChange(targetSeat);
  });

  bus.on('reststop:changeNightHour', ({ nightHour }) => {
    network.setNightHour(nightHour);
  });

  // Mola & ESC Hızlı Menü kısayolları
  window.addEventListener('keydown', (e) => {
    if (!inSession) return;

    // ESC akış önceliği: 1) Spotify CarPlay -> 2) Mola paneli -> 3) Yardım [H] -> 4) Hızlı Menü
    if (e.code === 'Escape' && !e.repeat) {
      e.preventDefault();
      if (spotifyUI.isOpen) {
        spotifyUI.setOpen(false);
      } else if (hud.isRestStopPanelOpen) {
        restStops.leaveRestStop(vehicleController.telemetry.roadS);
      } else if (hud.isHelpDrawerOpen) {
        hud.toggleMinimalMode();
      } else if (hud.isPauseMenuOpen) {
        resumeFromPauseMenu();
      } else {
        openPauseMenu();
      }
      return;
    }

    if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
      return;
    }
    if (e.code === 'KeyJ' && !e.repeat) {
      spotifyUI.toggle();
      return;
    }
    if (e.code === 'KeyM' && !e.repeat) {
      restStops.summonRestStopNow(vehicleController.telemetry.roadS);
    } else if (
      e.code === 'KeyE' &&
      !e.repeat &&
      restStops.state.approaching &&
      restStops.state.distanceMeters <= 45
    ) {
      restStops.enterRestStop();
    }
  });

  // --- Ana Oyun Döngüsü ---
  engine.onUpdate((dt, elapsed) => {
    bumpSoundCooldown = Math.max(0, bumpSoundCooldown - dt);

    if (!inSession || !network.state) {
      environment.update(dt, lobbyCamBase);
      world.update(18, elapsed, lobbyCamBase);
      traffic.update(elapsed, 18, spline);
      weather.update(dt, 6, lobbyCarPos.x, lobbyCarPos.y, lobbyCarPos.z, lobbyRoadSample.yaw);
      engine.camera.position.set(
        lobbyCamBase.x + Math.sin(elapsed * 0.25) * 0.16,
        lobbyCamBase.y,
        lobbyCamBase.z,
      );
      engine.camera.lookAt(lobbyLookTarget);
      return;
    }

    const bayOpenRight = restStops.isBayOpenRight(vehicleController.telemetry.roadS);
    const telemetry = vehicleController.update(dt, network.isDriver, spline, bayOpenRight);

    // Trafik fazı senkronu:
    // - Sürücü kendi sunucu zamanını telemetriye damgalar ve aynı değerle trafiği günceller.
    // - Yolcu ise araba konumuyla AYNI üstel lerp'ten geçen telemetry.trafficTimeSec değerini kullanır ->
    //   80-180 ms ağ gecikmesinde bile araba ile trafik arasındaki mesafe santimetresine kadar aynı kalır!
    const trafficTimeSec = network.isDriver
      ? network.getServerElapsedSec()
      : telemetry.trafficTimeSec > 0
        ? telemetry.trafficTimeSec
        : network.getServerElapsedSec();
    if (network.isDriver) {
      telemetry.trafficTimeSec = trafficTimeSec;
    }

    // Trafiği çarpışma kontrolünden hemen önce güncelle ki sürücü ve yolcu aynı pozisyona baksın
    carWorldPosTmp.set(telemetry.worldX, telemetry.worldY, telemetry.worldZ);
    const zone = world.getZoneAt(telemetry.roadS);

    world.update(telemetry.roadS, elapsed, carWorldPosTmp);
    traffic.update(trafficTimeSec, telemetry.roadS, spline);

    // Trafik araçlarının gerçek 3D hitbox çarpışmasını çöz (içinden geçmeyi engelle)
    if (network.isDriver) {
      const hit = traffic.resolvePlayerCollisions(telemetry);
      if (hit.collided && bumpSoundCooldown <= 0) {
        ambientAudio.playSoftBump(hit.impactStrength);
        bumpSoundCooldown = 0.45;
      }
    }

    sync.updateDriverTelemetry(dt, telemetry);

    weather.update(
      dt,
      telemetry.speedKmh,
      telemetry.worldX,
      telemetry.worldY,
      telemetry.worldZ,
      telemetry.worldYaw,
    );
    restStops.update(telemetry.roadS, telemetry.speedKmh);
    // Yavaş ve akıcı 24 saatlik gece-gündüz döngüsü (1 oyun saati ≈ 48 gerçek saniye -> tam döngü ~19 dk)
    network.state.nightHour = (network.state.nightHour + dt / 48) % 24;
    environment.setNightHour(network.state.nightHour);
    environment.setRouteAtmosphere(zone.natureFactor);
    environment.update(dt, carWorldPosTmp, telemetry.worldYaw);

    // Aracı gerçek 3D dünya konumuna ve yönelimine yerleştir
    cameraLook.update(dt);
    seatManager.setLookOffset(cameraLook.headYaw, cameraLook.headPitch);
    seatManager.updateCamera(
      dt,
      elapsed,
      telemetry,
      network.localPlayerId,
      network.state.cockpit,
    );

    // Gün doğumu & gün batımı göz alma (solar glare) etkisi — güneş gözlüğü takılınca %92 söner!
    const glareReading = environment.computeSunGlare(engine.camera);
    const effectiveGlare = localGlassesActive ? glareReading.rawGlare * 0.08 : glareReading.rawGlare;
    if (sunGlareOverlay) {
      const opStr = effectiveGlare > 0.005 ? Math.min(0.82, effectiveGlare * 0.86).toFixed(3) : '0';
      if (opStr !== lastGlareOpacity) {
        sunGlareOverlay.style.opacity = opStr;
        lastGlareOpacity = opStr;
      }
      if (effectiveGlare > 0.005) {
        const sx = `${glareReading.screenX.toFixed(1)}%`;
        const sy = `${glareReading.screenY.toFixed(1)}%`;
        if (sx !== lastGlareX) {
          sunGlareOverlay.style.setProperty('--sun-x', sx);
          lastGlareX = sx;
        }
        if (sy !== lastGlareY) {
          sunGlareOverlay.style.setProperty('--sun-y', sy);
          lastGlareY = sy;
        }
      }
    }
    engine.renderer.toneMappingExposure = localGlassesActive
      ? 1.18
      : 1.3 + effectiveGlare * 0.44;

    // Solo modda çalan Spotify şarkısı bitince kuyruktaki sıradaki şarkıya otomatik geç
    const roomMusic = network.state.music ?? null;
    const serverNowMs = network.getServerNowMs();
    if (network.isSolo && roomMusic?.isPlaying && roomMusic.current) {
      const elapsedMs = roomMusic.positionMs + Math.max(0, serverNowMs - roomMusic.updatedAtServerMs);
      if (elapsedMs >= roomMusic.current.durationMs + 700) {
        network.nextMusicTrack();
      }
    }

    const jamParticipants = seatManager.getJamParticipants(network.state.players);
    cockpitBuilder.update(
      dt,
      elapsed,
      telemetry,
      network.state.cockpit,
      network.state.nightHour,
      restStops.state,
      weather.raining,
      zone.label,
      jamParticipants,
      roomMusic,
      serverNowMs,
    );

    cockpitBuilder.mirrorRenderer.render(
      engine.renderer,
      engine.scene,
      cockpitBuilder.root,
      network.state.cockpit.mirrorAngleX,
      network.state.cockpit.mirrorAngleY,
    );

    sync.updateLocalPose(dt, cameraLook.headYaw, cameraLook.headPitch, 0, 0);

    const anyWindowOpen = Object.values(network.state.cockpit.windowsOpen).some(Boolean);
    ambientAudio.update(telemetry.speedKmh, telemetry.rpmNorm, weather.raining, anyWindowOpen);

    hud.updateTelemetry(telemetry, network.state, zone.label);
  });

  engine.start();
}

void bootstrap();
