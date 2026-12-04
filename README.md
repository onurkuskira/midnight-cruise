# 🌙 Gece Sürüşü (Midnight Cruise)

Arkadaşlarla Discord/MicUp üzerinde sohbet ederken arkada akıp giden, rekabet veya puan baskısı olmayan, tarayıcı tabanlı çok oyunculu chill gece sürüşü ve sosyal takılma (hangout) oyunu.

## Klasör ve Modül Mimarisi

```
midnight-cruise/
├── server/                     # Çok oyunculu oda ve senkronizasyon sunucusu (WebSocket)
│   ├── index.ts                # WS sunucusu (ws://localhost:8787)
│   └── RoomManager.ts          # Oda kodu, 5 koltuk ataması, mola/rol değişimi ve yayın
└── src/
    ├── main.ts                 # Modülleri EventBus ile bağlayan orkestratör
    ├── style.css               # Gece temalı cam/neon arayüz stilleri
    ├── shared/                 # İstemci & sunucu ortak tipler ve sabitler
    │   ├── types.ts
    │   └── constants.ts
    ├── core/                   # Three.js sahne/render motoru ve event veriyolu
    │   ├── Engine.ts
    │   └── EventBus.ts
    ├── lobby/                  # 1. LOBBY: Tek/Çok kişilik giriş, özelleştirme, davet linki
    │   ├── LobbyManager.ts
    │   └── LobbyUI.ts
    ├── network/                # 2. NETWORK: Solo & WebSocket soyutlaması ve senkronizasyon
    │   ├── NetworkManager.ts
    │   └── SyncController.ts
    ├── world/                  # 3. WORLD: Gece atmosferi, şehir/sahil yolu, yağmur, ses ve duraklar
    │   ├── NightEnvironment.ts
    │   ├── RoadGenerator.ts
    │   ├── WeatherSystem.ts
    │   ├── AmbientAudio.ts
    │   └── RestStopManager.ts
    ├── vehicle/                # 4. VEHICLE: Sakin WASD sürüş, 3D kokpit, canlı gösterge, dikiz aynası ve koltuklar
    │   ├── VehicleController.ts
    │   ├── CockpitBuilder.ts
    │   ├── DashboardDisplay.ts
    │   ├── RearviewMirrorRenderer.ts
    │   └── SeatManager.ts
    └── interactions/           # 5. INTERACTIONS: Fare (sağ el) kokpit etkileşimleri ve HUD
        ├── RightHandController.ts
        ├── CockpitControls.ts
        └── InteractionHUD.ts
```

## Çalıştırma

```bash
npm install
npm run dev
```

- İstemci ve Çok Oyunculu Sunucu (HTTP + WebSocket): `http://localhost:5173`

