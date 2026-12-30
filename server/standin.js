// Stand-in board and judge, used when no Claude API key is set (or an AI call fails).
// Clearly labelled in the UI so testers know it isn't the real AI.

const LISTS = {
  nba: {
    keys: ["nba", "basketball", "hoops", "starting five", "lakers", "raptors"],
    items: [
      ["Michael Jordan", "Six rings, six Finals MVPs, zero mercy"],
      ["LeBron James", "All-time scoring leader, does everything"],
      ["Kareem Abdul-Jabbar", "The skyhook nobody could stop"],
      ["Magic Johnson", "6'9\" point guard, Showtime conductor"],
      ["Bill Russell", "Eleven rings in thirteen seasons"],
      ["Wilt Chamberlain", "Scored 100 in a single game"],
      ["Larry Bird", "Trash talk backed by three straight MVPs"],
      ["Tim Duncan", "The Big Fundamental, five titles"],
      ["Shaquille O'Neal", "Most dominant force of the 2000s"],
      ["Kobe Bryant", "Mamba Mentality, 81-point night"],
      ["Stephen Curry", "Changed the geometry of the game"],
      ["Hakeem Olajuwon", "The Dream Shake, back-to-back titles"],
      ["Kevin Durant", "Seven-foot scorer with a guard's handle"],
      ["Giannis Antetokounmpo", "Freak athlete, 50 in a closeout game"],
      ["Nikola Jokić", "Passing centre, multiple MVPs"],
      ["Oscar Robertson", "Averaged a triple-double for a season"],
      ["Jerry West", "Literally the logo"],
      ["Dirk Nowitzki", "The one-legged fadeaway, 2011 title"],
      ["Allen Iverson", "Pound for pound the toughest scorer"],
      ["Kevin Garnett", "Anything is possible, defensive menace"],
      ["Dwyane Wade", "Flash, three rings, elite shot blocking guard"],
      ["Charles Barkley", "Round Mound of Rebound"],
      ["Scottie Pippen", "The ultimate number two"],
      ["Dennis Rodman", "Rebounding savant, chaos agent"],
      ["Vince Carter", "Half man, half amazing"],
      ["Kawhi Leonard", "The shot that bounced four times"],
      ["Chris Paul", "Point God, steals and assists"],
      ["Steve Nash", "Two MVPs, 50-40-90 regular"],
      ["Moses Malone", "Fo, fo, fo"],
      ["John Stockton", "All-time assists and steals leader"],
      ["Patrick Ewing", "Knicks legend, nineties enforcer"],
      ["Russell Westbrook", "Triple-double machine"],
    ],
  },
  food: {
    keys: ["food", "eat", "patio", "toronto", "restaurant", "snack", "dinner", "lunch", "street"],
    items: [
      ["Peameal bacon sandwich", "St. Lawrence Market classic"],
      ["Jamaican beef patty", "Flaky, spicy, under three bucks"],
      ["Butter chicken roti", "Big, saucy, two-hand job"],
      ["Montreal-style bagel", "Wood-fired, sesame, warm"],
      ["Pho on Spadina", "Late-night broth that fixes everything"],
      ["Dim sum cart run", "Har gow, siu mai, turnip cake"],
      ["Poutine", "Fries, curds, gravy, regret"],
      ["Jerk chicken plate", "Rice and peas, festival on the side"],
      ["Doubles", "Trini street food, slight pepper"],
      ["Shawarma plate", "Garlic sauce is the whole point"],
      ["Bánh mì", "Crunchy baguette, pickled carrot"],
      ["Ramen", "Rich tonkotsu, soft egg"],
      ["Tacos al pastor", "Pineapple and spit-roasted pork"],
      ["Kathi roll", "Kolkata street wrap"],
      ["Nashville hot chicken", "Pickles and pain"],
      ["Butter tart", "Ontario's sticky national treasure"],
      ["Korean fried chicken", "Double fried, soy garlic"],
      ["Neapolitan pizza", "Leopard-spotted crust"],
      ["Biryani", "Layered rice, raita on the side"],
      ["Falafel wrap", "Tahini, pickled turnip, crunch"],
      ["Soup dumplings", "Burn your tongue, worth it"],
      ["Smash burger", "Crispy edges, American cheese"],
      ["Fish and chips", "Halibut, malt vinegar"],
      ["Pupusas", "Salvadoran, curtido on top"],
      ["Bubble tea", "Brown sugar, extra pearls"],
      ["Churros", "Cinnamon sugar, chocolate dip"],
      ["Halo-halo", "Filipino shaved ice dessert"],
      ["Chicken tikka poutine", "Toronto fusion at its finest"],
      ["Gelato", "Pistachio, obviously"],
      ["Mango lassi", "Cold, thick, perfect"],
      ["Sushi pizza", "A Toronto invention"],
      ["Arepa", "Venezuelan, stuffed with reina pepiada"],
    ],
  },
  zombie: {
    keys: ["zombie", "apocalypse", "survive", "survival", "island", "stranded"],
    items: [
      ["An ER nurse", "Stitches, triage, calm under pressure"],
      ["A retired army engineer", "Builds walls out of anything"],
      ["Your uncle with a pickup", "Has a full tank and opinions"],
      ["A marathon runner", "Can outrun the slow ones forever"],
      ["A farmer", "Knows how to grow actual food"],
      ["A locksmith", "Every door is a suggestion"],
      ["A ham radio nerd", "Talks to survivors across the country"],
      ["A chef", "Turns canned beans into morale"],
      ["A competitive archer", "Silent, reusable ammo"],
      ["A mechanic", "Keeps the getaway car alive"],
      ["A pharmacist", "Knows which pills matter"],
      ["A golden retriever", "Morale plus early warning"],
      ["A hockey goalie", "Pads, mask, fearless"],
      ["A conspiracy theorist", "Has been prepping since 2012"],
      ["A kindergarten teacher", "Can manage absolute chaos"],
      ["An electrician", "Gets the lights back on"],
      ["A carpenter", "Barricades by lunch"],
      ["A park ranger", "Knows the woods and the water"],
      ["A stand-up comedian", "Keeps everyone sane"],
      ["A fisherman", "Protein without leaving the dock"],
      ["A parkour athlete", "Rooftop escape routes"],
      ["A beekeeper", "Honey never spoils"],
      ["A negotiator", "Talks rival groups down"],
      ["A paramedic", "Field medicine on the move"],
      ["A scavenger kid", "Knows every hiding spot in town"],
      ["A plumber", "Clean water is everything"],
      ["A martial arts instructor", "Hands-on crowd control"],
      ["A pilot", "Gets you out if there's a runway"],
      ["A botanist", "Knows what you can safely eat"],
      ["A grandmother who canned everything", "Pantry stocked for a decade"],
      ["A drone hobbyist", "Scouts ahead without risk"],
      ["A tattoo artist", "Steady hands, sterile needles"],
    ],
  },
  powers: {
    keys: ["power", "superpower", "super", "hero", "ability", "magic"],
    items: [
      ["Teleportation", "Skip traffic forever"],
      ["Flight", "The classic"],
      ["Invisibility", "Great for snacks, bad for ethics"],
      ["Time pause", "Ten extra minutes whenever you want"],
      ["Super strength", "Moving day is solved"],
      ["Mind reading", "A blessing and a curse"],
      ["Healing touch", "Fixes anyone, including you"],
      ["Speak every language", "Instant friends anywhere"],
      ["Shape-shifting", "Be anyone, anything"],
      ["Perfect memory", "Never forget a name again"],
      ["Super speed", "Errands in seconds"],
      ["Weather control", "Patio season all year"],
      ["Talk to animals", "Your cat finally explains itself"],
      ["Telekinesis", "Remote is always in reach"],
      ["Never need sleep", "Eight bonus hours a day"],
      ["Luck manipulation", "Every parking spot is yours"],
      ["X-ray vision", "Find your keys through the couch"],
      ["Breathe underwater", "Scuba with no tank"],
      ["Duplication", "Be at two parties at once"],
      ["Instant expertise", "Learn any skill in a minute"],
      ["Force fields", "Nothing touches you"],
      ["Plant growth", "Garden of the year, every year"],
      ["Electricity control", "Phone is always charged"],
      ["Danger sense", "Spidey tingle, built in"],
      ["Elasticity", "Reach the top shelf from the couch"],
      ["Fire breathing", "Barbecue anywhere"],
      ["Night vision", "No more stubbed toes"],
      ["Portal creation", "A door to anywhere"],
      ["Immortality", "Strong start, weird ending"],
      ["Persuasion", "Every argument, won"],
      ["Age at will", "Pick your best year"],
      ["Super hearing", "Hear every group chat in the room"],
    ],
  },
};

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffle(arr, seed) {
  const a = arr.slice();
  let s = seed || 1;
  for (let i = a.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickList(prompt) {
  const p = prompt.toLowerCase();
  for (const list of Object.values(LISTS)) {
    if (list.keys.some((k) => p.includes(k))) return list.items;
  }
  // No match: a wildcard mix so custom prompts still play.
  return Object.values(LISTS).flatMap((l) => l.items);
}

export function standinBoard(prompt, count) {
  const items = shuffle(pickList(prompt), hash(prompt) ^ Date.now());
  const out = [];
  for (let i = 0; i < count; i++) {
    const [name, blurb] = items[i % items.length];
    out.push({ name: i < items.length ? name : `${name} (again)`, blurb });
  }
  return out;
}

export function standinSwap(prompt, existingNames) {
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  const items = shuffle(pickList(prompt), Date.now());
  const found = items.find(([n]) => !taken.has(n.toLowerCase()));
  const [name, blurb] = found || ["Mystery pick", "Nobody knows what this is"];
  return { name, blurb };
}

const ROASTS = [
  "This squad looks like it was drafted during a fire drill.",
  "Bold strategy: spend everything early, pray later.",
  "Some real value picks in here, and also some real crimes.",
  "This lineup has main character energy and side character results.",
  "The vibes are immaculate. The logic is missing.",
  "Every pick makes sense alone. Together, chaos.",
  "A team built entirely on confidence.",
  "Quietly the most dangerous roster in the room.",
];

export function standinVerdict(prompt, teams) {
  const scored = teams.map((t) => {
    const quality = t.picks.reduce((s, p) => s + (hash(prompt + p.name) % 10) + 1, 0);
    const pitchBonus = t.pitch ? 2 : 0;
    const raw = quality / Math.max(1, t.picks.length) + pitchBonus;
    const best = t.picks.slice().sort((a, b) => (hash(prompt + b.name) % 10) - (hash(prompt + a.name) % 10))[0];
    return { t, raw, best };
  });
  scored.sort((a, b) => b.raw - a.raw);
  const winner = scored[0];
  return {
    winnerId: winner.t.playerId,
    headline: `${winner.t.name} takes it (stand-in judge)`,
    rationale: `The stand-in judge liked ${winner.best?.name ?? "this squad"} most${
      winner.best ? ` at ${winner.best.price} tokens` : ""
    }. This is a placeholder until the AI Judge is switched on.`,
    teams: scored.map((s, i) => ({
      playerId: s.t.playerId,
      score: Math.max(1, Math.min(10, Math.round(s.raw))),
      take: s.best ? `Best pick: ${s.best.name} for ${s.best.price}.` : "No picks, no take.",
      roast: ROASTS[(hash(s.t.name + prompt) + i) % ROASTS.length],
    })),
  };
}
