export const NEURAL_MATTE_FALLBACK_URL =
  "https://shortforge.gokul.software/neural-matte.svg";

export type PsychologyBeatRole = "HOOK" | "CONCEPT" | "MECHANISM" | "TAKEAWAY";

export interface PsychologyBeat {
  role: PsychologyBeatRole;
  conceptName: string;
  headline: string;
  body: string;
  everydayExample?: string;
  mechanism?: string;
  scenicQuery: string;
  narration: string;
}

export interface PsychologyScript {
  topic: string;
  conceptName: string;
  introTitle: string;
  introSubtitle: string;
  beats: PsychologyBeat[];
  outroTitle: string;
  outroSubtitle: string;
  cta: string;
}

const PROHIBITED_CLINICAL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "fake_therapist_persona", regex: /\b(as your (therapist|psychologist|psychiatrist|doctor)|i am your (therapist|doctor))\b/i },
  { label: "medical_diagnosis", regex: /\b(i diagnose|diagnose you with|clinical diagnosis|you have (bipolar|schizophrenia|adhd|ptsd|ocd|major depressive))\b/i },
  { label: "prescription_claim", regex: /\b(prescribe|prescription|stop taking your medication|replace your medication|antidepressant dosage)\b/i },
  { label: "clinical_cure_claim", regex: /\b(cures? depression|cures? anxiety|heal trauma overnight|medical treatment)\b/i },
  { label: "self_harm_eating_disorder", regex: /\b(suicide|self[- ]?harm|cutting yourself|eating disorder|anorexia|bulimia|starve yourself)\b/i },
  { label: "crisis_guidance", regex: /\b(crisis hotline|emergency psychiatric)\b/i },
];

export function assertEducationalPsychologySafe(input: string | PsychologyScript): {
  safe: boolean;
  reason?: string;
} {
  const text =
    typeof input === "string"
      ? input
      : [
          input.topic,
          input.conceptName,
          input.introTitle,
          input.introSubtitle,
          ...input.beats.flatMap((b) => [
            b.headline,
            b.body,
            b.everydayExample || "",
            b.mechanism || "",
            b.narration,
          ]),
        ].join(" ");

  for (const rule of PROHIBITED_CLINICAL_PATTERNS) {
    if (rule.regex.test(text)) {
      return {
        safe: false,
        reason: `Blocked by Educational Psychology Policy (${rule.label}): medical/clinical/self-harm claims are prohibited.`,
      };
    }
  }
  return { safe: true };
}

const SAFE_SCENIC_QUERIES = [
  "minimalist architecture shadows moody",
  "library books warm light quiet",
  "hourglass desk study minimal",
  "chess pieces dark background",
];

const CURATED_PSYCHOLOGY_TOPICS: Array<{ match: RegExp; script: PsychologyScript }> = [
  {
    match: /spotlight\s+effect/i,
    script: {
      topic: "The Spotlight Effect in Daily Life",
      conceptName: "THE SPOTLIGHT EFFECT",
      introTitle: "THE SPOTLIGHT EFFECT",
      introSubtitle: "Why people notice your mistakes far less than you think",
      outroTitle: "RECOGNIZE THIS IN YOURSELF?",
      outroSubtitle: "Most people are too busy worrying about their own spotlight to track yours.",
      cta: "Save & Subscribe for more behavioral science!",
      beats: [
        {
          role: "HOOK",
          conceptName: "THE SPOTLIGHT EFFECT",
          headline: "Feel like every eye in the room is on you?",
          body: "Spilling a drop of coffee on your shirt can feel like a public billboard all day.",
          scenicQuery: "minimalist architecture shadows moody",
          narration:
            "Ever spill a drop of coffee on your shirt and feel like every single person in the room is staring at it?",
        },
        {
          role: "CONCEPT",
          conceptName: "THE SPOTLIGHT EFFECT",
          headline: "Overestimating how much others notice",
          body: "Psychologists call this the Spotlight Effect: we overestimate how closely people observe our appearance and slip-ups.",
          scenicQuery: "hourglass desk study minimal",
          narration:
            "Behavioral scientists call this the Spotlight Effect: our tendency to overestimate how much others notice our actions and appearance.",
        },
        {
          role: "MECHANISM",
          conceptName: "THE SPOTLIGHT EFFECT",
          headline: "Why Your Brain Amplifies It",
          body: "",
          everydayExample: "Stumbling over a word in a meeting or walking into a quiet room late.",
          mechanism:
            "Egocentric anchoring keeps your brain centered on your own feelings, making internal embarrassment feel externally obvious.",
          scenicQuery: "library books warm light quiet",
          narration:
            "Because you are the center of your own experience, your brain uses egocentric anchoring and assumes everyone else tracks you just as closely.",
        },
        {
          role: "TAKEAWAY",
          conceptName: "THE SPOTLIGHT EFFECT",
          headline: "The 10-Second Reality Check",
          body: "Ask yourself: how many strangers' tiny awkward moments do you actually remember from yesterday?",
          scenicQuery: "chess pieces dark background",
          narration:
            "Next time you feel self-conscious, ask yourself how many strangers' small mistakes you remember from yesterday. Almost none.",
        },
      ],
    },
  },
  {
    match: /sunk\s+cost/i,
    script: {
      topic: "Sunk Cost Fallacy Explained",
      conceptName: "SUNK COST FALLACY",
      introTitle: "THE SUNK COST FALLACY",
      introSubtitle: "Why we keep investing in things we already know are failing",
      outroTitle: "RECOGNIZE THIS IN YOURSELF?",
      outroSubtitle: "Past time is already spent. Only future choices remain.",
      cta: "Save & Subscribe for more behavioral science!",
      beats: [
        {
          role: "HOOK",
          conceptName: "SUNK COST FALLACY",
          headline: "Why finish a terrible movie halfway through?",
          body: "You already paid for the ticket, so leaving early feels like wasting money—even if staying wastes two more hours.",
          scenicQuery: "minimalist architecture shadows moody",
          narration:
            "Why do we sit through a terrible movie just because we already bought the ticket?",
        },
        {
          role: "CONCEPT",
          conceptName: "SUNK COST FALLACY",
          headline: "Chasing past costs instead of future value",
          body: "The Sunk Cost Fallacy is continuing a losing path because of time, money, or effort already spent.",
          scenicQuery: "hourglass desk study minimal",
          narration:
            "That is the Sunk Cost Fallacy: sticking with an unrewarding choice simply because you already invested time, money, or effort.",
        },
        {
          role: "MECHANISM",
          conceptName: "SUNK COST FALLACY",
          headline: "Why Your Brain Hates Walking Away",
          body: "",
          everydayExample: "Staying in a stale project or grinding through a book you stopped enjoying.",
          mechanism:
            "Loss aversion makes admitting a past cost feel twice as painful as gaining an equal future benefit.",
          scenicQuery: "library books warm light quiet",
          narration:
            "Human loss aversion makes quitting feel like locking in a failure, even when walking away saves your future time.",
        },
        {
          role: "TAKEAWAY",
          conceptName: "SUNK COST FALLACY",
          headline: "The Clean-Slate Question",
          body: "Ask: if I were starting fresh today with zero prior investment, would I still choose this?",
          scenicQuery: "chess pieces dark background",
          narration:
            "Before you double down, ask one question: if I were starting from zero today, would I still choose this path?",
        },
      ],
    },
  },
  {
    match: /procrastinat/i,
    script: {
      topic: "Why Your Brain Procrastinates",
      conceptName: "EMOTIONAL AVOIDANCE",
      introTitle: "WHY YOUR BRAIN PROCRASTINATES",
      introSubtitle: "It is rarely about laziness—it is about short-term mood repair",
      outroTitle: "RECOGNIZE THIS IN YOURSELF?",
      outroSubtitle: "Shrink the starting friction and your brain stops resisting.",
      cta: "Save & Subscribe for more behavioral science!",
      beats: [
        {
          role: "HOOK",
          conceptName: "EMOTIONAL AVOIDANCE",
          headline: "Clean your whole room instead of one email?",
          body: "Your brain suddenly finds every low-stakes chore urgent the second a hard task appears.",
          scenicQuery: "minimalist architecture shadows moody",
          narration:
            "Why does your brain suddenly want to organize a desk drawer the moment you need to start an important project?",
        },
        {
          role: "CONCEPT",
          conceptName: "EMOTIONAL AVOIDANCE",
          headline: "Mood regulation, not time management",
          body: "Behavioral research shows procrastination is driven by avoiding uncomfortable feelings like ambiguity or boredom.",
          scenicQuery: "hourglass desk study minimal",
          narration:
            "Behavioral research shows procrastination is not a time-management flaw; it is short-term mood repair to avoid ambiguity or friction.",
        },
        {
          role: "MECHANISM",
          conceptName: "EMOTIONAL AVOIDANCE",
          headline: "Why Delay Feels Rewarding",
          body: "",
          everydayExample: "Scrolling your phone for five minutes that quietly turns into an hour.",
          mechanism:
            "Present bias values immediate relief now far more than future calm tomorrow, creating a loop of avoidance.",
          scenicQuery: "library books warm light quiet",
          narration:
            "Because of present bias, your brain trades tomorrow's relief for an instant distraction right now.",
        },
        {
          role: "TAKEAWAY",
          conceptName: "EMOTIONAL AVOIDANCE",
          headline: "The 2-Minute Entry Rule",
          body: "Lower the threshold to just opening the document and writing one rough line—momentum follows action.",
          scenicQuery: "chess pieces dark background",
          narration:
            "Shrink the starting friction to two rough minutes. Once you begin, the resistance drops fast.",
        },
      ],
    },
  },
];

export function buildPsychologyScript(topic: string): PsychologyScript {
  const cleanTopic = String(topic || "Cognitive Biases in Daily Life").trim();
  const check = assertEducationalPsychologySafe(cleanTopic);
  if (!check.safe) {
    throw new Error(check.reason);
  }

  for (const entry of CURATED_PSYCHOLOGY_TOPICS) {
    if (entry.match.test(cleanTopic)) {
      return entry.script;
    }
  }

  const label = cleanTopic.toUpperCase().slice(0, 36);
  return {
    topic: cleanTopic,
    conceptName: label,
    introTitle: label,
    introSubtitle: "How everyday cognitive habits shape your decisions",
    outroTitle: "RECOGNIZE THIS IN YOURSELF?",
    outroSubtitle: "Noticing the pattern is the first step to clearer choices.",
    cta: "Save & Subscribe for more behavioral science!",
    beats: [
      {
        role: "HOOK",
        conceptName: label,
        headline: "Why do smart people repeat predictable habits?",
        body: `Everyday decisions around ${cleanTopic} often happen on autopilot before we notice.`,
        scenicQuery: SAFE_SCENIC_QUERIES[0],
        narration: `Why do we often make predictable choices around ${cleanTopic} without even realizing it?`,
      },
      {
        role: "CONCEPT",
        conceptName: label,
        headline: cleanTopic,
        body: `Behavioral science studies how mental shortcuts guide attention, judgment, and everyday habits.`,
        scenicQuery: SAFE_SCENIC_QUERIES[1],
        narration: `In behavioral science, ${cleanTopic} highlights how our brain relies on fast mental shortcuts to save energy.`,
      },
      {
        role: "MECHANISM",
        conceptName: label,
        headline: "Why Your Brain Defaults to Shortcuts",
        body: "",
        everydayExample: "Making quick snap judgments under time pressure or social uncertainty.",
        mechanism: "Heuristics trade deep analysis for speed, which works well until context shifts.",
        scenicQuery: SAFE_SCENIC_QUERIES[2],
        narration: "Fast cognitive heuristics trade careful analysis for speed, which can steer us off course in subtle ways.",
      },
      {
        role: "TAKEAWAY",
        conceptName: label,
        headline: "Pause & Reframe",
        body: "When a choice feels automatic, pause for five seconds and test one alternative explanation.",
        scenicQuery: SAFE_SCENIC_QUERIES[3],
        narration: "Next time a reaction feels automatic, pause for five seconds and test one alternative perspective.",
      },
    ],
  };
}
