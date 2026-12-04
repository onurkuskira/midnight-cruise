export type RouteBiome = 'city' | 'highway' | 'mountain';

export type RouteFeature =
  | 'none'
  | 'roundabout'
  | 'underpass'
  | 'overpass'
  | 'onramp'
  | 'highway_overpass'
  | 'mountain_tunnel';

export type MountainSubStyle = 'forest' | 'cliff' | 'valley';
export type TunnelPart = 'none' | 'entry' | 'mid' | 'exit';

export interface RouteZoneInfo {
  biome: RouteBiome;
  label: string;
  loopIndex: number;
  cycleS: number; // 0..CYCLE_LENGTH_METERS
  /** 0 = Mor Alacakaranlık Şehir, 0.5 = Otoban, 1.0 = Orman & Dağ Geçidi */
  natureFactor: number;
  /** 0..1 şehir bina yoğunluğu (merkezde 1.0 -> banliyöde kademeli 0.2 -> otobanda 0) */
  cityDensity: number;
  sectionProgress: number;
  feature: RouteFeature;
  mountainStyle: MountainSubStyle;
  tunnelPart: TunnelPart;
  tunnelName: string;
  returningToCity: boolean;
}

export const CHUNK_LEN = 80;
export const CYCLE_CHUNKS = 170; // 170 * 80m = 13.6 km kesintisiz döngü
export const CYCLE_LENGTH_METERS = CYCLE_CHUNKS * CHUNK_LEN;

// Lobide "OTOBAN & DAĞ" seçilirse çevre yolu çıkışı -> orman otobanı başından başlar
export const SCENIC_START_S = 6160;

/**
 * Gerçekçi şehircilik akışıyla 13.6 km kesintisiz döngü:
 * - 0.00 - 3.44 km (chunks 0..42)   : Yoğun Merkez & Palmiyeli Marina Bulvarı (şehir içi kavşak dahil)
 * - 3.44 - 5.20 km (chunks 43..64)  : Banliyö Geçişi — binalar kademeli alçalıp seyrekleşir, yeşil artar
 * - 5.20 - 6.00 km (chunks 65..74)  : Çevre Yolu Kavşağı & Mantıklı Otoyol Çıkış Alt Geçidi + Katılım Rampası
 * - 6.00 - 8.00 km (chunks 75..99)  : Çok Şeritli Kuzey Otobanı & Enine Üst Geçit Köprüleri
 * - 8.00 - 12.4 km (chunks 100..154): Orman Yolu, Taş Duvarlı Dağ Geçidi & Alp Vadisi (sıfır yol taşması)
 * - 12.4 - 13.6 km (chunks 155..169): Şehre Dönüş Otobanı -> Çevre Yolu Alt Geçidi -> Kademeli Şehir Girişi
 */
export class RouteDirector {
  getInfoAtS(s: number): RouteZoneInfo {
    const safeS = Math.max(0, s);
    const loopIndex = Math.floor(safeS / CYCLE_LENGTH_METERS);
    const cycleS = safeS % CYCLE_LENGTH_METERS;
    const chunkIdx = Math.floor(cycleS / CHUNK_LEN);

    let biome: RouteBiome = 'city';
    let label = 'Palmiyeli Mor Bulvar';
    let feature: RouteFeature = 'none';
    let natureFactor = 0;
    let cityDensity = 1.0;
    let sectionProgress = 0;
    let mountainStyle: MountainSubStyle = 'forest';
    let tunnelPart: TunnelPart = 'none';
    let tunnelName = '';
    let returningToCity = false;

    if (chunkIdx < 75) {
      biome = 'city';
      sectionProgress = cycleS / 6000;

      if (chunkIdx < 43) {
        // Yoğun şehir merkezi ve kesintisiz marina sahil bulvarı (0..3.44 km)
        cityDensity = 1.0;
        natureFactor = 0;
        if (chunkIdx === 19 || chunkIdx === 20) {
          feature = 'roundabout';
          label = 'Merkez Meydan Kavşağı';
        } else if (chunkIdx < 19) {
          label = loopIndex === 0 ? 'Palmiyeli Mor Bulvar' : `Mor Bulvar #${loopIndex + 1}`;
        } else if (chunkIdx < 34) {
          label = 'Marina Sahil Bulvarı';
        } else {
          label = 'Körfez & Midtown Bulvarı';
        }
      } else if (chunkIdx < 65) {
        // Sol yamaçta ışıklı banliyö villaları, sağda kesintisiz parıldayan deniz & körfez manzarası (3.44..5.20 km)
        const taper = (chunkIdx - 43) / 22; // 0 -> 1
        cityDensity = Math.max(0.24, 1.0 - taper * 0.76);
        natureFactor = taper * 0.28;
        label = taper < 0.5 ? 'Sahil Banliyö Bulvarı' : 'Körfez Çıkış Bulvarı';
      } else {
        // Çevre yolu bağlantı bölgesi: çevre yolu viyadüğünün altından geçen anlamlı alt geçit -> otoyol rampası
        const exitT = (chunkIdx - 65) / 10;
        cityDensity = Math.max(0.14, 0.24 * (1 - exitT));
        natureFactor = 0.28 + exitT * 0.14;

        if (chunkIdx === 68 || chunkIdx === 69) {
          feature = 'underpass';
          label = 'Çevre Yolu Alt Geçidi';
        } else if (chunkIdx >= 72) {
          feature = 'onramp';
          label = 'Otoyol Katılım Rampası';
        } else {
          label = 'Çevre Yolu · Sahil Bağlantısı';
        }
      }
    } else if (chunkIdx < 100) {
      biome = 'highway';
      cityDensity = 0;
      sectionProgress = (cycleS - 6000) / 2000;
      natureFactor = 0.42 + sectionProgress * 0.32;

      if (chunkIdx === 82 || chunkIdx === 92) {
        feature = 'highway_overpass';
        label = 'Kuzey Otobanı · Üst Geçit';
      } else {
        label = 'Kuzey Otobanı';
      }
    } else if (chunkIdx < 155) {
      biome = 'mountain';
      cityDensity = 0;
      sectionProgress = (cycleS - 8000) / 4400;
      natureFactor = 0.74 + Math.sin(Math.min(1, sectionProgress) * Math.PI) * 0.26;

      if (chunkIdx >= 113 && chunkIdx <= 115) {
        feature = 'mountain_tunnel';
        tunnelPart = chunkIdx === 113 ? 'entry' : chunkIdx === 115 ? 'exit' : 'mid';
        tunnelName = 'KUZEY DAĞ TÜNELİ · 240m';
        mountainStyle = 'cliff';
        label = 'Kuzey Dağ Tüneli';
      } else if (chunkIdx >= 133 && chunkIdx <= 135) {
        feature = 'mountain_tunnel';
        tunnelPart = chunkIdx === 133 ? 'entry' : chunkIdx === 135 ? 'exit' : 'mid';
        tunnelName = 'ALP ZİRVE TÜNELİ · 240m';
        mountainStyle = 'valley';
        label = 'Alp Zirve Tüneli';
      } else if (chunkIdx < 113) {
        mountainStyle = 'forest';
        label = 'Orman Yolu · Virajlar';
      } else if (chunkIdx < 133) {
        mountainStyle = 'cliff';
        label = 'Taş Duvarlı Dağ Geçidi';
      } else {
        mountainStyle = 'valley';
        label = 'Alp Vadisi · Göl Manzarası';
      }
    } else {
      // Şehre dönüş otoyolu -> çevre yolu alt geçidi -> kademeli banliyö şehir girişi
      biome = 'highway';
      returningToCity = true;
      sectionProgress = (cycleS - 12400) / 1200;
      natureFactor = Math.max(0, 0.72 * (1 - sectionProgress));
      cityDensity = chunkIdx >= 164 ? ((chunkIdx - 163) / 6) * 0.85 : 0;

      if (chunkIdx === 159) {
        feature = 'highway_overpass';
        label = 'Şehir Giriş Üst Geçidi';
      } else if (chunkIdx === 162 || chunkIdx === 163) {
        feature = 'underpass';
        label = 'Şehir Giriş Alt Geçidi';
      } else if (chunkIdx === 166 || chunkIdx === 167) {
        biome = 'city';
        feature = 'roundabout';
        label = 'Şehir Giriş Meydanı';
      } else if (chunkIdx >= 164) {
        biome = 'city';
        label = 'Şehir Giriş Bulvarı';
      } else {
        label = 'Şehir Dönüş Otobanı';
      }
    }

    return {
      biome,
      label,
      loopIndex,
      cycleS,
      natureFactor,
      cityDensity,
      sectionProgress,
      feature,
      mountainStyle,
      tunnelPart,
      tunnelName,
      returningToCity,
    };
  }

  getChunkFeature(chunkIndex: number): RouteFeature {
    return this.getInfoAtS(chunkIndex * CHUNK_LEN + CHUNK_LEN * 0.5).feature;
  }

  getChunkBiome(chunkIndex: number): RouteBiome {
    return this.getInfoAtS(chunkIndex * CHUNK_LEN + CHUNK_LEN * 0.5).biome;
  }
}
