/** SCRUM-134. The home page guides. Each one has its own page at /guides/<slug>. */
export interface Guide {
  slug: string;
  tag: string;
  /** Category slug from GET /api/categories. */
  category: string;
  title: string;
  readTime: string;
  image: string;
  intro: string;
  sections: { heading: string; body: string }[];
  tip: string;
  /** Product names, exactly as in the catalogue, shown under "Shop the guide". */
  picks: string[];
  sources: { publisher: string; title: string; url: string }[];
}

export const guides: readonly Guide[] = [
  {
    slug: "first-running-shoe",
    tag: "Running",
    category: "running",
    title: "How to pick your first running shoe",
    readTime: "2 min read",
    image: "/images/category-running.webp",
    intro:
      "You don't need the most expensive shoe to start running. You need one that suits where you run, fits properly, and feels good on your foot.",
    sections: [
      {
        heading: "Start with where you'll run",
        body: "Road shoes are made for pavement and smooth paths. They are light and flexible, with a fairly flat sole. Trail shoes are built for dirt, mud and rocks. They have deeper lugs for grip, tougher uppers, and a stiffer feel on uneven ground. If most of your runs are on streets or in the park, pick a road shoe. Our trail option, the Adidas Men Grey Flint TR Low Shoes, has a lugged outsole for uneven ground, but it is out of stock right now.",
      },
      {
        heading: "Get the fit right",
        body: "Leave about a thumb's width between your longest toe and the front of the shoe. The heel and midfoot should feel snug but not tight. Feet swell during the day, so try shoes on in the evening, when your feet are at their largest. Wear the socks you plan to run in, because they change how the shoe fits.",
      },
      {
        heading: "Choose by comfort, not by foot type",
        body: "You may hear that you must match a shoe to your \"pronation\", meaning how far your foot rolls inward. The evidence for this is weak. A large Cochrane review found that picking shoes by foot shape probably makes little or no difference to injuries, though those studies were on military recruits. Some researchers suggest simply choosing the shoe that feels most comfortable. That idea is not fully proven either, but it is a sensible place to start.",
      },
      {
        heading: "Cushioning in plain words",
        body: "Cushioning is the foam under your foot. More foam usually feels softer. Less foam lets you feel the ground more. Studies so far have not shown that softer soles reduce injuries, so go with what feels good to you. The Asics Women Gel Cushioning White Pink Shoe, the New Balance MR310 Women Cushioning Grey Purple Shoe and the Nike Women Grey Air Max 2011 Sports Shoes are all cushioned running shoes.",
      },
      {
        heading: "When to replace them, and a word on socks",
        body: "Most running shoes last about 300 to 500 miles (roughly 500 to 800 km). Replace them sooner if the sole is worn down, the heel is damaged, the upper is torn, or you notice new aches or blisters. Blisters come from rubbing plus moisture. Cotton tends to stay wet, so non-cotton sports socks are usually the better choice for running.",
      },
    ],
    tip: "Wear new shoes around the house before your first run, so you can still return them if something feels off.",
    picks: [
      "Asics Women Gel Cushioning White Pink Shoe",
      "New Balance MR310 Women Cushioning Grey Purple Shoe",
      "Puma Men Pack of 3 Sports Socks",
    ],
    sources: [
      {
        publisher: "REI Expert Advice",
        title: "Running Shoes Buying Guide",
        url: "https://www.rei.com/learn/expert-advice/running-shoes",
      },
      {
        publisher: "REI Expert Advice",
        title: "How to Get a Great Fit in Running Shoes",
        url: "https://www.rei.com/learn/expert-advice/how-should-running-shoes-fit.html",
      },
      {
        publisher: "Cochrane review (PubMed)",
        title: "Running shoes for preventing lower limb running injuries in adults",
        url: "https://pubmed.ncbi.nlm.nih.gov/35993829/",
      },
      {
        publisher: "British Journal of Sports Medicine (PubMed)",
        title: "Nigg et al. 2015, the comfort filter",
        url: "https://pubmed.ncbi.nlm.nih.gov/26221015/",
      },
      {
        publisher: "HPRC, Uniformed Services University",
        title: "Blisters: sock it to 'em",
        url: "https://hprc-online.org/physical-fitness/injury-prevention/blisters-sock-it-em",
      },
    ],
  },
  {
    slug: "air-force-1-vs-old-skool",
    tag: "Sneakers",
    category: "sneakers",
    title: "Air Force 1 vs Old Skool: which classic fits you?",
    readTime: "2 min read",
    image: "/images/category-sneakers.webp",
    intro:
      "Both are low-top classics you can wear every day, but they feel very different on foot. Here is what sets them apart.",
    sections: [
      {
        heading: "Where they come from",
        body: "The Air Force 1 arrived in 1982 as a basketball shoe. Bruce Kilgore designed it, and it was the first basketball shoe with Nike Air cushioning. The Old Skool came out in 1977 under the name Style 36. It was the first Vans shoe with the side stripe, which began as a doodle by co-founder Paul Van Doren and was first called the \"jazz stripe\". It was also the first Vans skate shoe with leather panels, added to make it last longer.",
      },
      {
        heading: "Look and materials",
        body: "The Air Force 1 is the chunkier shoe. The Nike Men Air Force 1 White Shoes come in white leather with a perforated toe, so they look clean and sporty. The Old Skool is slimmer. Its classic build mixes suede and canvas with a padded collar. The Vans Men Maroon Old Skool Shoes bring more colour, with a black side stripe against the maroon.",
      },
      {
        heading: "Sole and feel",
        body: "The Air Force 1 sits on a thick cupsole with foam and an Air unit inside. It feels cushioned, but Nike notes the midsole is heavier than on many everyday sneakers. The Old Skool has a flat vulcanised sole with the Vans waffle pattern underneath. It bends easily, grips well and lets you feel the ground. Skaters call that board feel. The trade-off is less cushioning.",
      },
      {
        heading: "Fit and care",
        body: "Nike says the Air Force 1 tends to run big because the toe area is roomy. Going half a size down gives a snug fit, while wide feet often suit the usual size. Old Skool reviewers mostly report a true-to-size fit. Feet differ, so try them on if you can. For care, clean white leather by hand, not in the washing machine. Brush suede gently and use very little water, because too much can leave marks.",
      },
      {
        heading: "Pick this if...",
        body: "Choose the Air Force 1 if you want cushioning, a chunky shape and plain white leather. Choose the Old Skool if you want a slimmer, flexible shoe, a lower price and some colour. Like the Vans look but want a high-top? The Vans Men Black Sk8-Hi Shoes have the white side stripe.",
      },
    ],
    tip: "Try shoes on with the socks you plan to wear. Nike notes that socks and insoles change how the Air Force 1 fits.",
    picks: ["Nike Men Air Force 1 White Shoes", "Vans Men Maroon Old Skool Shoes", "Vans Men Black Sk8-Hi Shoes"],
    sources: [
      {
        publisher: "Nike",
        title: "Nike DNA Artifacts: Air Force 1",
        url: "https://www.nike.com/launch/t/nike-dna-artifacts-air-force-1",
      },
      {
        publisher: "Nike",
        title: "Official Air Force 1 Sizing Guide and Tips",
        url: "https://www.nike.com/a/air-force-1-sizing",
      },
      { publisher: "Vans", title: "The Story of Vans", url: "https://www.vans.com/en-us/about" },
      {
        publisher: "Vans",
        title: "How to Clean Your Vans Shoes",
        url: "https://www.vans.com/en-us/news/how-to-clean-vans-shoes",
      },
      {
        publisher: "Grailed",
        title: "A Cultural Force: The History of the Air Force 1",
        url: "https://www.grailed.com/drycleanonly/air-force-1-history",
      },
    ],
  },
  {
    slug: "training-basics-under-50",
    tag: "Gym",
    category: "gym",
    title: "Five training basics you can buy under $50",
    readTime: "2 min read",
    image: "/images/category-gym.webp",
    intro:
      "The WHO and the CDC both advise adults to get at least 150 minutes of moderate aerobic activity a week, plus muscle-strengthening work on two or more days. Those strength days are easier to keep up with a few basics, and each of these five costs under $50.",
    sections: [
      {
        heading: "A soft spot for floor work",
        body: "The Roll-Up Exercise Mats, Set of 2 give you two mats for yoga, stretching and floor work. Use one for glute bridges, crunches and your cool-down stretches. A mat puts some padding between your joints and a hard floor. Keep the second one spare, or lend it to a training partner.",
      },
      {
        heading: "Light weights to learn the moves",
        body: "The Rubber Hex Dumbbells, 2.5 kg and 5 kg come as one dumbbell of each weight, so they suit one-arm exercises. Try bent-over rows and shoulder presses, one side at a time. Flat-sided heads stop a dumbbell rolling far when you put it down, and a rubber coating is kinder to floors. Mayo Clinic suggests picking a weight you can lift 12 to 15 times with good form, then moving up slowly.",
      },
      {
        heading: "One weight for bigger moves",
        body: "The REP Fitness Kettlebell is a black kettlebell with a wide handle. Good first moves are the goblet squat and the Romanian deadlift. Swings are more advanced, so leave them until the basics feel steady. No single starting weight fits everyone. Begin light, check your form, and add load gradually.",
      },
      {
        heading: "Comfort for your hands",
        body: "The Fingerless Training Gloves have an adjustable wrist strap. Gloves put a layer between your palms and the handle. That cuts down on blisters and calluses, and it helps when your hands get sweaty. They are a comfort choice, not a must: you can train just as hard without them. Wash them often, because they soak up sweat.",
      },
      {
        heading: "Somewhere to carry it all",
        body: "The Puma Unisex Big Cat Duffle Bag has a shoulder strap for the trip to the gym. Pack your gloves, a towel, water and a pair of training shoes. Mayo Clinic notes that shoes with good grip protect your feet and help stop you slipping while you lift.",
      },
    ],
    tip: "Warm up with 5 to 10 minutes of brisk walking before you lift, and avoid training the same muscles two days in a row.",
    picks: ["Rubber Hex Dumbbells, 2.5 kg and 5 kg", "Roll-Up Exercise Mats, Set of 2", "REP Fitness Kettlebell"],
    sources: [
      {
        publisher: "World Health Organization",
        title: "Physical activity",
        url: "https://www.who.int/initiatives/behealthy/physical-activity",
      },
      {
        publisher: "CDC",
        title: "Adult Activity: An Overview",
        url: "https://www.cdc.gov/physical-activity-basics/guidelines/adults.html",
      },
      {
        publisher: "Mayo Clinic",
        title: "Weight training: do's and don'ts of proper technique",
        url: "https://www.mayoclinic.org/healthy-lifestyle/fitness/in-depth/weight-training/art-20045842",
      },
      {
        publisher: "Cleveland Clinic",
        title: "Is kettlebell training right for you?",
        url: "https://health.clevelandclinic.org/is-kettlebell-training-right-for-you",
      },
      {
        publisher: "Gear Patrol",
        title: "Do you need weightlifting gloves?",
        url: "https://www.gearpatrol.com/fitness/a41410271/do-you-need-weightlifting-gloves/",
      },
    ],
  },
];

/** The guide with this slug, or undefined. */
export function guideBySlug(slug: string): Guide | undefined {
  return guides.find((guide) => guide.slug === slug);
}
