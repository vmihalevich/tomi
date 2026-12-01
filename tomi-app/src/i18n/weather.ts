import { S } from '@/settings/store';

/**
 * The words the weather widget says.
 *
 * They are here and not in the provider's answer on purpose: both Open-Meteo and MET Norway
 * describe the sky in English, and piping that through would have put "PARTLY CLOUDY" on a
 * Japanese screen — which is exactly what the widget used to do with its hardcoded demo
 * line. The provider sends a code; the code picks a phrase; the phrase exists in all fifteen
 * languages or it does not exist at all.
 *
 * Its own file rather than a block inside `extra.ts`: eleven sky states in fifteen languages
 * is a table, and a table wants a page of its own.
 */
export type WeatherCode =
  | 'clear' | 'mainly_clear' | 'partly_cloudy' | 'overcast' | 'fog'
  | 'drizzle' | 'rain' | 'showers' | 'sleet' | 'snow' | 'thunder';

type WKey =
  | WeatherCode
  | 'humidity' | 'wind' | 'unitMs' | 'unitMph' | 'noData' | 'tapLocate'
  // the day-arc widget: everything about where the sun is, computed on the device
  | 'sunrise' | 'sunset' | 'daylight' | 'golden' | 'polarDay' | 'polarNight' | 'noPlace';

/**
 * The English table, and the one every other language falls back to.
 */
const WEATHER_EN: Record<WKey, string> = {
  clear: 'CLEAR',
  mainly_clear: 'MOSTLY CLEAR',
  partly_cloudy: 'PARTLY CLOUDY',
  overcast: 'OVERCAST',
  fog: 'FOG',
  drizzle: 'DRIZZLE',
  rain: 'RAIN',
  showers: 'SHOWERS',
  sleet: 'SLEET',
  snow: 'SNOW',
  thunder: 'THUNDERSTORM',
  humidity: 'HUMIDITY',
  wind: 'WIND',
  unitMs: 'M/S',
  // only ever reached from an en-US interface — see units() in scenes/widgets.ts
  unitMph: 'MPH',
  noData: 'NO WEATHER DATA RIGHT NOW',
  tapLocate: 'TAP FOR MY LOCATION',
  sunrise: 'SUNRISE',
  sunset: 'SUNSET',
  daylight: 'DAYLIGHT',
  golden: 'GOLDEN HOUR',
  polarDay: 'THE SUN NEVER SETS',
  polarNight: 'THE SUN NEVER RISES',
  noPlace: 'PLACE UNKNOWN',
};

const WEATHER_DICTS: Record<string, Partial<Record<WKey, string>>> = {
  en: WEATHER_EN,
  ru: {
    clear: 'ЯСНО',
    mainly_clear: 'МАЛООБЛАЧНО',
    partly_cloudy: 'ПЕРЕМЕННАЯ ОБЛАЧНОСТЬ',
    overcast: 'ПАСМУРНО',
    fog: 'ТУМАН',
    drizzle: 'МОРОСЬ',
    rain: 'ДОЖДЬ',
    showers: 'ЛИВЕНЬ',
    sleet: 'МОКРЫЙ СНЕГ',
    snow: 'СНЕГ',
    thunder: 'ГРОЗА',
    humidity: 'ВЛАЖНОСТЬ',
    wind: 'ВЕТЕР',
    unitMs: 'М/С',
    noData: 'СЕЙЧАС НЕТ ДАННЫХ О ПОГОДЕ',
    tapLocate: 'НАЖМИ — УТОЧНИТЬ МЕСТО',
    sunrise: 'ВОСХОД',
    sunset: 'ЗАКАТ',
    daylight: 'ДЛИНА ДНЯ',
    golden: 'ЗОЛОТОЙ ЧАС',
    polarDay: 'СОЛНЦЕ НЕ ЗАХОДИТ',
    polarNight: 'СОЛНЦЕ НЕ ВСХОДИТ',
    noPlace: 'МЕСТО НЕИЗВЕСТНО',
  },
  uk: {
    clear: 'ЯСНО',
    mainly_clear: 'МАЛОХМАРНО',
    partly_cloudy: 'МІНЛИВА ХМАРНІСТЬ',
    overcast: 'ХМАРНО',
    fog: 'ТУМАН',
    drizzle: 'МЖИЧКА',
    rain: 'ДОЩ',
    showers: 'ЗЛИВА',
    sleet: 'МОКРИЙ СНІГ',
    snow: 'СНІГ',
    thunder: 'ГРОЗА',
    humidity: 'ВОЛОГІСТЬ',
    wind: 'ВІТЕР',
    unitMs: 'М/С',
    noData: 'ЗАРАЗ НЕМАЄ ДАНИХ ПРО ПОГОДУ',
    tapLocate: 'НАТИСНИ — УТОЧНИТИ МІСЦЕ',
    sunrise: 'СХІД СОНЦЯ',
    sunset: 'ЗАХІД СОНЦЯ',
    daylight: 'ТРИВАЛІСТЬ ДНЯ',
    golden: 'ЗОЛОТА ГОДИНА',
    polarDay: 'СОНЦЕ НЕ ЗАХОДИТЬ',
    polarNight: 'СОНЦЕ НЕ СХОДИТЬ',
    noPlace: 'МІСЦЕ НЕВІДОМЕ',
  },
  de: {
    clear: 'KLAR',
    mainly_clear: 'MEIST KLAR',
    partly_cloudy: 'TEILS BEWÖLKT',
    overcast: 'BEDECKT',
    fog: 'NEBEL',
    drizzle: 'NIESELREGEN',
    rain: 'REGEN',
    showers: 'SCHAUER',
    sleet: 'SCHNEEREGEN',
    snow: 'SCHNEE',
    thunder: 'GEWITTER',
    humidity: 'FEUCHTE',
    wind: 'WIND',
    unitMs: 'M/S',
    noData: 'GERADE KEINE WETTERDATEN',
    tapLocate: 'TIPPEN: MEIN STANDORT',
    sunrise: 'SONNENAUFGANG',
    sunset: 'SONNENUNTERGANG',
    daylight: 'TAGESLÄNGE',
    golden: 'GOLDENE STUNDE',
    polarDay: 'DIE SONNE GEHT NICHT UNTER',
    polarNight: 'DIE SONNE GEHT NICHT AUF',
    noPlace: 'ORT UNBEKANNT',
  },
  fr: {
    clear: 'CIEL DÉGAGÉ',
    mainly_clear: 'PEU NUAGEUX',
    partly_cloudy: 'PARTIELLEMENT NUAGEUX',
    overcast: 'COUVERT',
    fog: 'BROUILLARD',
    drizzle: 'BRUINE',
    rain: 'PLUIE',
    showers: 'AVERSES',
    sleet: 'NEIGE FONDUE',
    snow: 'NEIGE',
    thunder: 'ORAGE',
    humidity: 'HUMIDITÉ',
    wind: 'VENT',
    unitMs: 'M/S',
    noData: 'PAS DE DONNÉES MÉTÉO POUR L’INSTANT',
    tapLocate: 'TOUCHER : MA POSITION',
    sunrise: 'LEVER DU SOLEIL',
    sunset: 'COUCHER DU SOLEIL',
    daylight: 'DURÉE DU JOUR',
    golden: 'HEURE DORÉE',
    polarDay: 'LE SOLEIL NE SE COUCHE PAS',
    polarNight: 'LE SOLEIL NE SE LÈVE PAS',
    noPlace: 'LIEU INCONNU',
  },
  es: {
    clear: 'DESPEJADO',
    mainly_clear: 'POCO NUBOSO',
    partly_cloudy: 'PARCIALMENTE NUBLADO',
    overcast: 'CUBIERTO',
    fog: 'NIEBLA',
    drizzle: 'LLOVIZNA',
    rain: 'LLUVIA',
    showers: 'CHUBASCOS',
    sleet: 'AGUANIEVE',
    snow: 'NIEVE',
    thunder: 'TORMENTA',
    humidity: 'HUMEDAD',
    wind: 'VIENTO',
    unitMs: 'M/S',
    noData: 'AHORA MISMO NO HAY DATOS DEL TIEMPO',
    tapLocate: 'TOCA: MI UBICACIÓN',
    sunrise: 'AMANECER',
    sunset: 'ATARDECER',
    daylight: 'DURACIÓN DEL DÍA',
    golden: 'HORA DORADA',
    polarDay: 'EL SOL NO SE PONE',
    polarNight: 'EL SOL NO SALE',
    noPlace: 'LUGAR DESCONOCIDO',
  },
  it: {
    clear: 'SERENO',
    mainly_clear: 'POCO NUVOLOSO',
    partly_cloudy: 'PARZIALMENTE NUVOLOSO',
    overcast: 'COPERTO',
    fog: 'NEBBIA',
    drizzle: 'PIOVIGGINE',
    rain: 'PIOGGIA',
    showers: 'ROVESCI',
    sleet: 'NEVISCHIO',
    snow: 'NEVE',
    thunder: 'TEMPORALE',
    humidity: 'UMIDITÀ',
    wind: 'VENTO',
    unitMs: 'M/S',
    noData: 'NESSUN DATO METEO AL MOMENTO',
    tapLocate: 'TOCCA: LA MIA POSIZIONE',
    sunrise: 'ALBA',
    sunset: 'TRAMONTO',
    daylight: 'DURATA DEL GIORNO',
    golden: 'ORA D’ORO',
    polarDay: 'IL SOLE NON TRAMONTA',
    polarNight: 'IL SOLE NON SORGE',
    noPlace: 'LUOGO SCONOSCIUTO',
  },
  pt: {
    clear: 'CÉU LIMPO',
    mainly_clear: 'POUCO NUBLADO',
    partly_cloudy: 'PARCIALMENTE NUBLADO',
    overcast: 'ENCOBERTO',
    fog: 'NEVOEIRO',
    drizzle: 'CHUVISCO',
    rain: 'CHUVA',
    showers: 'AGUACEIROS',
    sleet: 'CHUVA COM NEVE',
    snow: 'NEVE',
    thunder: 'TROVOADA',
    humidity: 'HUMIDADE',
    wind: 'VENTO',
    unitMs: 'M/S',
    noData: 'SEM DADOS METEOROLÓGICOS AGORA',
    tapLocate: 'TOQUE: A MINHA LOCALIZAÇÃO',
    sunrise: 'NASCER DO SOL',
    sunset: 'PÔR DO SOL',
    daylight: 'DURAÇÃO DO DIA',
    golden: 'HORA DOURADA',
    polarDay: 'O SOL NÃO SE PÕE',
    polarNight: 'O SOL NÃO NASCE',
    noPlace: 'LOCAL DESCONHECIDO',
  },
  pl: {
    clear: 'BEZCHMURNIE',
    mainly_clear: 'MAŁE ZACHMURZENIE',
    partly_cloudy: 'CZĘŚCIOWE ZACHMURZENIE',
    overcast: 'POCHMURNO',
    fog: 'MGŁA',
    drizzle: 'MŻAWKA',
    rain: 'DESZCZ',
    showers: 'PRZELOTNE OPADY',
    sleet: 'DESZCZ ZE ŚNIEGIEM',
    snow: 'ŚNIEG',
    thunder: 'BURZA',
    humidity: 'WILGOTNOŚĆ',
    wind: 'WIATR',
    unitMs: 'M/S',
    noData: 'BRAK DANYCH POGODOWYCH',
    tapLocate: 'DOTKNIJ: MOJA LOKALIZACJA',
    sunrise: 'WSCHÓD SŁOŃCA',
    sunset: 'ZACHÓD SŁOŃCA',
    daylight: 'DŁUGOŚĆ DNIA',
    golden: 'ZŁOTA GODZINA',
    polarDay: 'SŁOŃCE NIE ZACHODZI',
    polarNight: 'SŁOŃCE NIE WSCHODZI',
    noPlace: 'NIEZNANE MIEJSCE',
  },
  tr: {
    clear: 'AÇIK',
    mainly_clear: 'ÇOĞUNLUKLA AÇIK',
    partly_cloudy: 'PARÇALI BULUTLU',
    overcast: 'KAPALI',
    fog: 'SİSLİ',
    drizzle: 'ÇİSENTİ',
    rain: 'YAĞMURLU',
    showers: 'SAĞANAK',
    sleet: 'KARLA KARIŞIK YAĞMUR',
    snow: 'KAR YAĞIŞLI',
    thunder: 'GÖK GÜRÜLTÜLÜ',
    humidity: 'NEM',
    wind: 'RÜZGÂR',
    unitMs: 'M/S',
    noData: 'ŞU AN HAVA VERİSİ YOK',
    tapLocate: 'DOKUN: KONUMUM',
    sunrise: 'GÜN DOĞUMU',
    sunset: 'GÜN BATIMI',
    daylight: 'GÜN UZUNLUĞU',
    golden: 'ALTIN SAAT',
    polarDay: 'GÜNEŞ BATMIYOR',
    polarNight: 'GÜNEŞ DOĞMUYOR',
    noPlace: 'KONUM BİLİNMİYOR',
  },
  zh: {
    clear: '晴',
    mainly_clear: '晴间少云',
    partly_cloudy: '局部多云',
    overcast: '阴',
    fog: '雾',
    drizzle: '毛毛雨',
    rain: '雨',
    showers: '阵雨',
    sleet: '雨夹雪',
    snow: '雪',
    thunder: '雷暴',
    humidity: '湿度',
    wind: '风速',
    unitMs: '米/秒',
    noData: '暂无天气数据',
    tapLocate: '点按使用我的位置',
    sunrise: '日出',
    sunset: '日落',
    daylight: '白昼时长',
    golden: '黄金时刻',
    polarDay: '极昼·太阳不落',
    polarNight: '极夜·太阳不升',
    noPlace: '位置未知',
  },
  ja: {
    clear: '快晴',
    mainly_clear: '晴れ',
    partly_cloudy: '晴れ時々曇り',
    overcast: '曇り',
    fog: '霧',
    drizzle: '霧雨',
    rain: '雨',
    showers: 'にわか雨',
    sleet: 'みぞれ',
    snow: '雪',
    thunder: '雷雨',
    humidity: '湿度',
    wind: '風速',
    unitMs: 'm/s',
    noData: '天気データがありません',
    tapLocate: 'タップで現在地',
    sunrise: '日の出',
    sunset: '日の入り',
    daylight: '昼の長さ',
    golden: 'ゴールデンアワー',
    polarDay: '白夜・日が沈まない',
    polarNight: '極夜・日が昇らない',
    noPlace: '場所が不明',
  },
  ko: {
    clear: '맑음',
    mainly_clear: '대체로 맑음',
    partly_cloudy: '부분적으로 흐림',
    overcast: '흐림',
    fog: '안개',
    drizzle: '이슬비',
    rain: '비',
    showers: '소나기',
    sleet: '진눈깨비',
    snow: '눈',
    thunder: '뇌우',
    humidity: '습도',
    wind: '바람',
    unitMs: 'm/s',
    noData: '지금은 날씨 정보가 없어요',
    tapLocate: '탭하면 내 위치',
    sunrise: '일출',
    sunset: '일몰',
    daylight: '낮 길이',
    golden: '골든아워',
    polarDay: '백야 · 해가 지지 않아요',
    polarNight: '극야 · 해가 뜨지 않아요',
    noPlace: '위치를 몰라요',
  },
  hi: {
    clear: 'साफ़ आसमान',
    mainly_clear: 'ज़्यादातर साफ़',
    partly_cloudy: 'आंशिक बादल',
    overcast: 'बादल छाए',
    fog: 'कोहरा',
    drizzle: 'बूंदाबांदी',
    rain: 'बारिश',
    showers: 'बौछारें',
    sleet: 'बर्फ़ीली बारिश',
    snow: 'बर्फ़बारी',
    thunder: 'गरज के साथ तूफ़ान',
    humidity: 'नमी',
    wind: 'हवा',
    unitMs: 'मी/से',
    noData: 'अभी मौसम की जानकारी नहीं है',
    tapLocate: 'स्थान के लिए टैप करें',
    sunrise: 'सूर्योदय',
    sunset: 'सूर्यास्त',
    daylight: 'दिन की अवधि',
    golden: 'गोल्डन आवर',
    polarDay: 'सूरज नहीं डूबता',
    polarNight: 'सूरज नहीं उगता',
    noPlace: 'जगह पता नहीं',
  },
  ar: {
    clear: 'صحو',
    mainly_clear: 'صحو غالباً',
    partly_cloudy: 'غائم جزئياً',
    overcast: 'غائم',
    fog: 'ضباب',
    drizzle: 'رذاذ',
    rain: 'مطر',
    showers: 'زخات مطر',
    sleet: 'مطر متجمد',
    snow: 'ثلج',
    thunder: 'عاصفة رعدية',
    humidity: 'الرطوبة',
    wind: 'الرياح',
    unitMs: 'م/ث',
    noData: 'لا توجد بيانات طقس الآن',
    tapLocate: 'اضغط لتحديد موقعي',
    sunrise: 'الشروق',
    sunset: 'الغروب',
    daylight: 'طول النهار',
    golden: 'الساعة الذهبية',
    polarDay: 'الشمس لا تغيب',
    polarNight: 'الشمس لا تشرق',
    noPlace: 'الموقع غير معروف',
  },
};

/** Translate a weather word; any gap in a locale falls back to English, as `t()` does. */
export function wt(k: WKey): string {
  return WEATHER_DICTS[S.lang]?.[k] ?? WEATHER_EN[k];
}

// ---- what a sky *means*, as data --------------------------------------------------------

/**
 * The overlay elements the weather can put on the face. A subset of `OverlayId`, written out
 * rather than imported: an i18n table has no business knowing what a face is made of, and
 * the three names are checked against the catalogue by the type of the caller instead.
 */
type WeatherOverlay = 'rain' | 'sun' | 'snow';

/** When an overlay applies. `high_sun` is glare: a low winter sun does not make you squint. */
type WeatherWhen = 'always' | 'day' | 'high_sun';

interface WeatherTraits {
  /** the ambient element this sky wears, or null for a sky with nothing to show */
  overlay: WeatherOverlay | null;
  when: WeatherWhen;
  /** wet enough that an umbrella is not a joke */
  wet: boolean;
  /** expression tags, in behaviour/expressions.ts's own vocabulary */
  tags: readonly string[];
  /** what standing in it does to the mood, per nudge: [valence, arousal] */
  mood: readonly [number, number];
  /** how much light the sky gives: 0 thick overcast, 1 blazing */
  light: number;
  /** 0 nothing to remark on · 1 notable · 2 rough · 3 stay indoors */
  severity: 0 | 1 | 2 | 3;
}

/**
 * Eleven skies, one row each.
 *
 * The behaviour layer used to carry this as a `RAINY` array plus a chain of `if (wet) …
 * else if (snowy) … else if (glare)`, which meant three of the eleven codes were handled by
 * name and the other eight fell through to nothing — `overcast` and `fog` said as much about
 * the face as a clear blue sky did, which is to say nothing at all. A row per code cannot
 * have that gap: adding a twelfth condition to `WeatherCode` fails the build until it has
 * one, which is exactly the reminder a chain of ifs never gives you.
 */
export const WEATHER_TRAITS: Record<WeatherCode, WeatherTraits> = {
  clear: {
    overlay: 'sun', when: 'high_sun', wet: false,
    tags: ['sun', 'up'], mood: [0.06, 0.04], light: 1, severity: 0,
  },
  mainly_clear: {
    overlay: 'sun', when: 'high_sun', wet: false,
    tags: ['sun', 'up'], mood: [0.04, 0.03], light: 0.9, severity: 0,
  },
  partly_cloudy: {
    overlay: null, when: 'always', wet: false,
    tags: ['idle', 'calm'], mood: [0.01, 0], light: 0.7, severity: 0,
  },
  overcast: {
    overlay: null, when: 'always', wet: false,
    tags: ['quiet', 'down'], mood: [-0.03, -0.02], light: 0.42, severity: 0,
  },
  fog: {
    overlay: null, when: 'always', wet: false,
    tags: ['quiet', 'weird'], mood: [-0.02, -0.03], light: 0.35, severity: 1,
  },
  drizzle: {
    overlay: 'rain', when: 'always', wet: true,
    tags: ['rain', 'quiet'], mood: [-0.03, -0.02], light: 0.4, severity: 1,
  },
  rain: {
    overlay: 'rain', when: 'always', wet: true,
    tags: ['rain', 'down'], mood: [-0.05, -0.02], light: 0.34, severity: 1,
  },
  showers: {
    // the widget draws showers with the sun still behind them, and that is what they are:
    // wet and bright at once, so the mood loses valence but gains arousal
    overlay: 'rain', when: 'always', wet: true,
    tags: ['rain', 'weather'], mood: [-0.03, 0.03], light: 0.55, severity: 1,
  },
  sleet: {
    overlay: 'rain', when: 'always', wet: true,
    tags: ['rain', 'cold'], mood: [-0.06, 0.02], light: 0.38, severity: 2,
  },
  snow: {
    // Snow is the one bad-weather row with a positive valence, and deliberately so.
    //
    // `light` is 0.45 and not the 0.6 it started at: the column is about how much light the
    // *sky* gives, and a snowing sky is a thick one — the brightness people associate with
    // snow comes off the ground. At 0.6 the `window` scene drew the sun visibly through a
    // blizzard, which is the sort of thing only looking at it catches.
    overlay: 'snow', when: 'always', wet: false,
    tags: ['snow', 'cold'], mood: [0.02, 0.02], light: 0.45, severity: 1,
  },
  thunder: {
    overlay: 'rain', when: 'always', wet: true,
    tags: ['rain', 'down', 'weird'], mood: [-0.07, 0.12], light: 0.3, severity: 3,
  },
};

/**
 * Which element this sky should be wearing right now, or null.
 *
 * The `when` column is resolved here so no caller has to re-derive "is the sun high": one
 * function, one place, and the hysteresis that decides how long an element stays stays where
 * it belongs — with the consumer, because that is a fact about time and not about the sky.
 */
export function weatherOverlay(
  code: WeatherCode,
  ctx: { isDay: boolean; hour: number },
): WeatherOverlay | null {
  const tr = WEATHER_TRAITS[code];
  if (!tr.overlay) return null;
  if (tr.when === 'day' && !ctx.isDay) return null;
  if (tr.when === 'high_sun' && (!ctx.isDay || ctx.hour < 10 || ctx.hour >= 18)) return null;
  return tr.overlay;
}
