export interface GuessFlagRound {
  countryName: string;
  iso2: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  region: string;
  clues: [string, string, string];
  flagFact: string;
  flagUrl: string;
  scenicQuery: string;
}

export const TOPO_MATTE_FALLBACK_URL = "https://shortforge.gokul.software/topo-matte.svg";

const VERIFIED_FLAG_BANK: Omit<GuessFlagRound, "flagUrl">[] = [
  {
    countryName: "Japan",
    iso2: "JP",
    difficulty: "EASY",
    region: "asia",
    clues: ["Island nation in East Asia", "Home to Mount Fuji and bullet trains", "Known as the Land of the Rising Sun"],
    flagFact: "The crimson circle symbolizes the rising sun against a pure white field.",
    scenicQuery: "Mount Fuji Japan landscape scenery",
  },
  {
    countryName: "Brazil",
    iso2: "BR",
    difficulty: "EASY",
    region: "americas",
    clues: ["Largest country in South America", "Home to the Amazon Rainforest", "27 white stars mirror the night sky over Rio"],
    flagFact: "The green field represents lush forests, while the gold diamond stands for mineral wealth.",
    scenicQuery: "Rio de Janeiro Sugarloaf Mountain Brazil landscape",
  },
  {
    countryName: "Switzerland",
    iso2: "CH",
    difficulty: "EASY",
    region: "europe",
    clues: ["Landlocked Alpine nation in Central Europe", "One of only two square sovereign flags", "Famous for neutrality and watchmaking"],
    flagFact: "The bold white cross on red dates back to 14th-century Swiss confederate banners.",
    scenicQuery: "Swiss Alps Matterhorn Switzerland mountains landscape",
  },
  {
    countryName: "Nepal",
    iso2: "NP",
    difficulty: "MEDIUM",
    region: "asia",
    clues: ["Himalayan nation between India and China", "Only non-rectangular national flag in the world", "Home to Mount Everest"],
    flagFact: "Its twin crimson pennants represent the Himalayan peaks and two major religions.",
    scenicQuery: "Himalayas Mount Everest Nepal mountains landscape",
  },
  {
    countryName: "Bhutan",
    iso2: "BT",
    difficulty: "HARD",
    region: "asia",
    clues: ["Landlocked Buddhist kingdom in the Himalayas", "Measures Gross National Happiness", "Features a white dragon holding jewels"],
    flagFact: "The Thunder Dragon Druk symbolizes purity and the nation's protective spiritual heritage.",
    scenicQuery: "Paro Taktsang Bhutan monastery mountains landscape",
  },
  {
    countryName: "Estonia",
    iso2: "EE",
    difficulty: "MEDIUM",
    region: "europe",
    clues: ["Baltic state on the Gulf of Finland", "One of the world's most digitally advanced nations", "Horizontal stripes of blue, black, and white"],
    flagFact: "Blue stands for the sky, black for dark soil, and white for snow and freedom.",
    scenicQuery: "Tallinn Old Town Estonia architecture skyline",
  },
  {
    countryName: "Croatia",
    iso2: "HR",
    difficulty: "MEDIUM",
    region: "europe",
    clues: ["Adriatic nation famous for Dubrovnik", "Features a red-and-white checkerboard shield", "Five smaller shields crown the main coat of arms"],
    flagFact: "The five crown shields represent the historic regions that form modern Croatia.",
    scenicQuery: "Dubrovnik Croatia coastline historic walls landscape",
  },
  {
    countryName: "Portugal",
    iso2: "PT",
    difficulty: "EASY",
    region: "europe",
    clues: ["Westernmost country on mainland Europe", "Golden armillary sphere sits behind the shield", "Famous for Atlantic explorers and fado music"],
    flagFact: "Green represents hope for the future, while red honors those who served the nation.",
    scenicQuery: "Lisbon Sintra Portugal historic architecture landscape",
  },
  {
    countryName: "Kenya",
    iso2: "KE",
    difficulty: "MEDIUM",
    region: "africa",
    clues: ["East African nation famous for savanna safaris", "Features a traditional Maasai shield and crossed spears", "Red, black, and green stripes separated by white"],
    flagFact: "The Maasai shield and spears symbolize the defense of freedom and heritage.",
    scenicQuery: "Mount Kenya savanna landscape wildlife nature",
  },
  {
    countryName: "Morocco",
    iso2: "MA",
    difficulty: "MEDIUM",
    region: "africa",
    clues: ["North African kingdom on the Atlantic and Mediterranean", "Features a five-pointed green star on crimson", "Famous for Marrakech and the Atlas Mountains"],
    flagFact: "The five-pointed Seal of Solomon represents wisdom, peace, and the five pillars.",
    scenicQuery: "Atlas Mountains Morocco desert landscape architecture",
  },
  {
    countryName: "Canada",
    iso2: "CA",
    difficulty: "EASY",
    region: "americas",
    clues: ["Second-largest country in the world by area", "Centered with an eleven-pointed red leaf", "Stretches from the Atlantic to the Pacific"],
    flagFact: "The red maple leaf has served as a Canadian national emblem for over 150 years.",
    scenicQuery: "Banff Lake Louise Rocky Mountains Canada landscape",
  },
  {
    countryName: "South Korea",
    iso2: "KR",
    difficulty: "EASY",
    region: "asia",
    clues: ["East Asian technology powerhouse on a peninsula", "Red-and-blue Taegeuk circle in the center", "Surrounded by four black trigrams"],
    flagFact: "The Taegeuk represents cosmic balance while the four trigrams signify heaven, earth, water, and fire.",
    scenicQuery: "Seoul Bukhansan Gyeongbokgung South Korea landscape",
  },
];

export function resolveDeterministicFlagUrl(iso2: string): string {
  const code = String(iso2 || "").trim().toLowerCase();
  if (!/^[a-z]{2}$/.test(code)) {
    throw new Error(`[GuessFlag] Invalid ISO-3166-1 alpha-2 code: '${iso2}'`);
  }
  return `https://flagcdn.com/w640/${code}.png`;
}

export function buildGuessFlagRounds(topic: string, count = 5): GuessFlagRound[] {
  const lower = String(topic || "").toLowerCase();
  let pool = VERIFIED_FLAG_BANK;
  if (lower.includes("europe")) {
    const eu = VERIFIED_FLAG_BANK.filter((c) => c.region === "europe");
    if (eu.length >= count) pool = eu;
    else pool = [...eu, ...VERIFIED_FLAG_BANK.filter((c) => c.region !== "europe")];
  } else if (lower.includes("asia")) {
    const as = VERIFIED_FLAG_BANK.filter((c) => c.region === "asia");
    pool = [...as, ...VERIFIED_FLAG_BANK.filter((c) => c.region !== "asia")];
  } else if (lower.includes("hard")) {
    pool = [...VERIFIED_FLAG_BANK].sort((a, b) => (a.difficulty === "HARD" ? -1 : b.difficulty === "HARD" ? 1 : 0));
  }

  const seen = new Set<string>();
  const rounds: GuessFlagRound[] = [];
  for (const item of pool) {
    const iso = item.iso2.toUpperCase();
    if (seen.has(iso)) continue;
    seen.add(iso);
    rounds.push({
      ...item,
      iso2: iso,
      flagUrl: resolveDeterministicFlagUrl(iso),
    });
    if (rounds.length >= count) break;
  }
  return rounds;
}
