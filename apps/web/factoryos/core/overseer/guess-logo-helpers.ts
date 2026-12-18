export const BRAND_MATTE_FALLBACK_URL =
  "https://shortforge.gokul.software/brand-matte.svg";

export type LogoCategory = "Tech" | "Automotive" | "Gaming" | "Food & Drink" | "Global Brands";
export type LogoDifficulty = "EASY" | "MEDIUM" | "HARD";

export interface BrandLogoSpec {
  brandName: string;
  slug: string;
  brandColor: string; // High-contrast hex on dark slate (#111827)
  category: LogoCategory;
  difficulty: LogoDifficulty;
  clues: [string, string, string];
  logoFact: string;
}

export interface GuessLogoRound extends BrandLogoSpec {
  logoUrl: string;
}

export function isHighContrastHex(hex: string): boolean {
  const clean = String(hex || "").replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance >= 0.16;
}

export function resolveDeterministicLogoUrl(slug: string, brandColor: string): string {
  const cleanSlug = String(slug || "").trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(cleanSlug)) {
    throw new Error(`[GuessLogo] Invalid Simple Icons slug '${slug}'`);
  }
  const cleanHex = String(brandColor || "FFFFFF").replace(/^#/, "").toUpperCase();
  const safeHex = isHighContrastHex(cleanHex) ? cleanHex : "FFFFFF";
  return `https://cdn.simpleicons.org/${cleanSlug}/${safeHex}`;
}

export const VERIFIED_LOGO_BANK: BrandLogoSpec[] = [
  {
    brandName: "Spotify",
    slug: "spotify",
    brandColor: "1DB954",
    category: "Tech",
    difficulty: "EASY",
    clues: ["Swedish audio streaming giant", "Known for three curved soundwave bars", "Founded in Stockholm in 2006"],
    logoFact: "The three tilted bars represent wireless music waves radiating outward.",
  },
  {
    brandName: "Apple",
    slug: "apple",
    brandColor: "FFFFFF",
    category: "Tech",
    difficulty: "EASY",
    clues: ["Cupertino hardware and software maker", "Minimalist fruit silhouette with a bite", "Created iPhone, Mac, and iPad"],
    logoFact: "Rob Janoff added the bite in 1977 so the silhouette wouldn't be mistaken for a cherry.",
  },
  {
    brandName: "Netflix",
    slug: "netflix",
    brandColor: "E50914",
    category: "Global Brands",
    difficulty: "EASY",
    clues: ["Started as DVD-by-mail in 1997", "Signature folded ribbon letter N", "Famous for its 'Ta-dum' intro sound"],
    logoFact: "The red folded ribbon N symbol was designed in 2016 to scale cleanly on mobile icons.",
  },
  {
    brandName: "Tesla",
    slug: "tesla",
    brandColor: "E31937",
    category: "Automotive",
    difficulty: "EASY",
    clues: ["American electric vehicle pioneer", "Stylized T resembling a motor cross-section", "Named after inventor Nikola Tesla"],
    logoFact: "The stylized T represents a single pole sticking out of an electric motor stator.",
  },
  {
    brandName: "GitHub",
    slug: "github",
    brandColor: "FFFFFF",
    category: "Tech",
    difficulty: "MEDIUM",
    clues: ["World's largest code hosting platform", "Features the iconic Octocat silhouette", "Acquired by Microsoft in 2018"],
    logoFact: "The Octocat mascot was originally drawn by Simon Oxley as 'Octopuss' in 2006.",
  },
  {
    brandName: "Nike",
    slug: "nike",
    brandColor: "FFFFFF",
    category: "Global Brands",
    difficulty: "EASY",
    clues: ["Oregon-based sportswear powerhouse", "Single fluid swoosh wing stroke", "Named after the Greek goddess of victory"],
    logoFact: "Design student Carolyn Davidson created the Swoosh in 1971 for just \$35.",
  },
  {
    brandName: "Nintendo",
    slug: "nintendo",
    brandColor: "E60012",
    category: "Gaming",
    difficulty: "EASY",
    clues: ["Kyoto gaming giant founded in 1889", "Pill-shaped racetrack wordmark frame", "Home of Mario, Zelda, and Switch"],
    logoFact: "Started in 1889 making handmade Hanafuda playing cards in Kyoto, Japan.",
  },
  {
    brandName: "PlayStation",
    slug: "playstation",
    brandColor: "0070D1",
    category: "Gaming",
    difficulty: "MEDIUM",
    clues: ["Sony's flagship gaming division since 1994", "Standing P casting a 3D S shadow", "Famous for triangle, circle, cross, square"],
    logoFact: "Manabu Sakamoto designed the 3D optical illusion P-and-S mark before the 1994 launch.",
  },
  {
    brandName: "Discord",
    slug: "discord",
    brandColor: "5865F2",
    category: "Tech",
    difficulty: "MEDIUM",
    clues: ["Voice and community chat platform", "Smiling game-controller mascot named Clyde", "Launched in 2015 for gamers"],
    logoFact: "The friendly controller-shaped mascot inside the bubble is officially named Clyde.",
  },
  {
    brandName: "Airbnb",
    slug: "airbnb",
    brandColor: "FF5A5F",
    category: "Global Brands",
    difficulty: "MEDIUM",
    clues: ["Global home-sharing marketplace", "Looping symbol called the 'Belo'", "Combines people, places, love, and A"],
    logoFact: "The 'Belo' mark was crafted in 2014 to look like a heart, pin, person, and letter A.",
  },
  {
    brandName: "YouTube",
    slug: "youtube",
    brandColor: "FF0000",
    category: "Tech",
    difficulty: "EASY",
    clues: ["World's largest video platform", "Rounded red screen with white play triangle", "Founded by three PayPal alumni in 2005"],
    logoFact: "The rounded red rectangle mimics a classic CRT television screen framing a play button.",
  },
  {
    brandName: "Adidas",
    slug: "adidas",
    brandColor: "FFFFFF",
    category: "Global Brands",
    difficulty: "EASY",
    clues: ["German sportswear brand from Herzogenaurach", "Three ascending parallel bars forming a mountain", "Founded by Adolf Dassler in 1949"],
    logoFact: "The tilted three-bar mountain represents challenges to overcome.",
  },
  {
    brandName: "BMW",
    slug: "bmw",
    brandColor: "1C69D4",
    category: "Automotive",
    difficulty: "MEDIUM",
    clues: ["Bavarian luxury automaker from Munich", "Quartered circle in blue and white", "Known for the 'Ultimate Driving Machine'"],
    logoFact: "The blue and white quarters honor the state colors of Bavaria, Germany.",
  },
  {
    brandName: "Toyota",
    slug: "toyota",
    brandColor: "EB0A1E",
    category: "Automotive",
    difficulty: "MEDIUM",
    clues: ["World's top-selling automaker from Japan", "Three overlapping ovals forming a T", "Pioneered the hybrid Prius in 1997"],
    logoFact: "Every letter of 'TOYOTA' is hidden inside the three overlapping ellipses.",
  },
  {
    brandName: "McDonald's",
    slug: "mcdonalds",
    brandColor: "FFC72C",
    category: "Food & Drink",
    difficulty: "EASY",
    clues: ["Global fast-food icon founded in California", "Twin golden parabolic arches forming M", "Famous for Big Mac and fries"],
    logoFact: "The Golden Arches originally came from the architectural roof beams of early 1950s restaurants.",
  },
  {
    brandName: "Starbucks",
    slug: "starbucks",
    brandColor: "00704A",
    category: "Food & Drink",
    difficulty: "EASY",
    clues: ["Seattle-born global coffeehouse chain", "Crowned twin-tailed siren emblem", "Founded near Pike Place Market in 1971"],
    logoFact: "The logo depicts a twin-tailed siren inspired by a 16th-century Norse woodcut.",
  },
  {
    brandName: "NVIDIA",
    slug: "nvidia",
    brandColor: "76B900",
    category: "Tech",
    difficulty: "MEDIUM",
    clues: ["Pioneer of GPUs and AI compute chips", "Spiral eye emblem in bright lime green", "Headquartered in Santa Clara, California"],
    logoFact: "The all-seeing eye spiral pairs with the Latin root 'invidia' (envy).",
  },
  {
    brandName: "Docker",
    slug: "docker",
    brandColor: "2496ED",
    category: "Tech",
    difficulty: "HARD",
    clues: ["Containerization platform for developers", "Blue whale carrying stacked shipping containers", "Mascot is named Moby Dock"],
    logoFact: "Moby Dock carries stacked containers symbolizing isolated software workloads.",
  },
  {
    brandName: "Figma",
    slug: "figma",
    brandColor: "F24E1E",
    category: "Tech",
    difficulty: "HARD",
    clues: ["Browser-first collaborative UI design tool", "Five colorful geometric pill shapes forming F", "Used by product designers worldwide"],
    logoFact: "The modular five-shape F reflects vector primitives and multi-user collaboration.",
  },
  {
    brandName: "Stripe",
    slug: "stripe",
    brandColor: "635BFF",
    category: "Tech",
    difficulty: "HARD",
    clues: ["Global online payments infrastructure", "Slanted bold S or clean wordmark in indigo", "Founded by the Collison brothers"],
    logoFact: "Named for the magnetic stripe on credit cards that it helped bring to the internet API era.",
  },
  {
    brandName: "Volkswagen",
    slug: "volkswagen",
    brandColor: "38BDF8",
    category: "Automotive",
    difficulty: "MEDIUM",
    clues: ["German automaker meaning 'People's Car'", "Stacked V above W inside a crisp circle", "Created the Beetle and Golf"],
    logoFact: "Designed in 1937, the stacked V-over-W monogram has stayed recognizable for nearly 90 years.",
  },
  {
    brandName: "Audi",
    slug: "audi",
    brandColor: "FFFFFF",
    category: "Automotive",
    difficulty: "EASY",
    clues: ["German luxury brand based in Ingolstadt", "Four interlocking horizontal rings", "Famous for Quattro all-wheel drive"],
    logoFact: "The four rings represent the 1932 merger of Audi, DKW, Horch, and Wanderer.",
  },
  {
    brandName: "Twitch",
    slug: "twitch",
    brandColor: "9146FF",
    category: "Gaming",
    difficulty: "MEDIUM",
    clues: ["Leading live-streaming site for gamers", "Purple speech bubble with two vertical eyes", "Acquired by Amazon in 2014"],
    logoFact: "The mascot is named Glitch, shaped like a chat bubble with pixel eyes.",
  },
  {
    brandName: "Xbox",
    slug: "xbox",
    brandColor: "107C10",
    category: "Gaming",
    difficulty: "EASY",
    clues: ["Microsoft's console gaming ecosystem", "Sphere sliced by a glowing green X", "Launched alongside Halo in 2001"],
    logoFact: "The name comes from 'DirectX Box', shortened to Xbox before launch.",
  },
  {
    brandName: "Ferrari",
    slug: "ferrari",
    brandColor: "FFD700",
    category: "Automotive",
    difficulty: "MEDIUM",
    clues: ["Italian supercar icon from Maranello", "Prancing horse inside a yellow shield", "Founded by Enzo Ferrari"],
    logoFact: "The prancing horse was originally the personal emblem of WWI Italian ace Francesco Baracca.",
  },
];

export function buildGuessLogoRounds(topic: string, count = 5): GuessLogoRound[] {
  const lower = String(topic || "").toLowerCase();
  let pool = [...VERIFIED_LOGO_BANK];

  if (lower.includes("tech")) {
    const tech = VERIFIED_LOGO_BANK.filter((b) => b.category === "Tech");
    const rest = VERIFIED_LOGO_BANK.filter((b) => b.category !== "Tech");
    pool = [...tech, ...rest];
  } else if (lower.includes("car") || lower.includes("auto") || lower.includes("gaming")) {
    const cg = VERIFIED_LOGO_BANK.filter((b) => b.category === "Automotive" || b.category === "Gaming");
    const rest = VERIFIED_LOGO_BANK.filter((b) => b.category !== "Automotive" && b.category !== "Gaming");
    pool = [...cg, ...rest];
  } else if (lower.includes("hard")) {
    const hard = VERIFIED_LOGO_BANK.filter((b) => b.difficulty === "HARD" || b.difficulty === "MEDIUM");
    const rest = VERIFIED_LOGO_BANK.filter((b) => b.difficulty === "EASY");
    pool = [...hard, ...rest];
  }

  const seen = new Set<string>();
  const selected: GuessLogoRound[] = [];
  for (const item of pool) {
    if (seen.has(item.slug)) continue;
    seen.add(item.slug);
    selected.push({
      ...item,
      logoUrl: resolveDeterministicLogoUrl(item.slug, item.brandColor),
    });
    if (selected.length >= count) break;
  }
  return selected;
}
