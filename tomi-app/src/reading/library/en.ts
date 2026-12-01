import type { LibText } from './types';

export const EN: readonly LibText[] = [
  // ---- level 1 ----
  {
    id: 'en-l1-cat',
    level: 1,
    lang: 'en',
    title: 'The Sunny Cat',
    body:
      'Mila has a grey cat called Button. Every morning Button jumps onto the windowsill. The sun is warm there. ' +
      'Button closes his eyes and purrs. When Mila comes home from school, he runs to the door to meet her. ' +
      'Then they play with a red ball.',
    questions: [
      { q: 'What colour is the cat?', options: ['Grey', 'Black', 'White'], answer: 0 },
      { q: 'Where does Button jump every morning?', options: ['Onto the sofa', 'Onto the windowsill', 'Into a box'], answer: 1 },
      { q: 'What do they play with?', options: ['A blue string', 'A red ball', 'A toy mouse'], answer: 1 },
    ],
  },
  {
    id: 'en-l1-rain',
    level: 1,
    lang: 'en',
    title: 'Puddles',
    body:
      'It rained all night. In the morning, Leo put on his yellow boots. He found the biggest puddle in the yard ' +
      'and jumped right in. Splash! A little frog jumped too. Leo laughed. The frog looked at him and hopped away ' +
      'into the grass.',
    questions: [
      { q: 'What colour were Leo’s boots?', options: ['Green', 'Yellow', 'Red'], answer: 1 },
      { q: 'What did Leo find in the yard?', options: ['A big puddle', 'A lost ball', 'A nest'], answer: 0 },
      { q: 'Who jumped too?', options: ['A dog', 'A bird', 'A frog'], answer: 2 },
    ],
  },
  {
    id: 'en-l1-pancakes',
    level: 1,
    lang: 'en',
    title: 'Grandma’s Pancakes',
    body:
      'On Sunday, Grandma makes pancakes. Anna helps her. She cracks two eggs and pours the milk. Grandma stirs ' +
      'the batter with a big spoon. The kitchen smells sweet. They put honey on the pancakes and eat them by the ' +
      'window together.',
    questions: [
      { q: 'On which day does Grandma make pancakes?', options: ['Saturday', 'Sunday', 'Monday'], answer: 1 },
      { q: 'How many eggs does Anna crack?', options: ['One', 'Two', 'Three'], answer: 1 },
      { q: 'What do they put on the pancakes?', options: ['Honey', 'Jam', 'Sugar'], answer: 0 },
    ],
  },
  {
    id: 'en-l1-boat',
    level: 1,
    lang: 'en',
    title: 'The Paper Boat',
    body:
      'Sam folded a small boat out of paper. He drew a sun on its side. At the pond, he set the boat on the water. ' +
      'The wind pushed it slowly to the other shore. A duck swam next to it, like a friend.',
    questions: [
      { q: 'What was the boat made of?', options: ['Wood', 'Paper', 'Plastic'], answer: 1 },
      { q: 'What did Sam draw on its side?', options: ['A star', 'A fish', 'A sun'], answer: 2 },
      { q: 'Who swam next to the boat?', options: ['A duck', 'A swan', 'A fish'], answer: 0 },
    ],
  },

  // ---- level 2 ----
  {
    id: 'en-l2-hedgehog',
    level: 2,
    lang: 'en',
    title: 'The Hedgehog Gets Ready',
    body:
      'In autumn, a small hedgehog named Pip began to get ready for winter. Every evening he walked along the edge ' +
      'of the garden and looked for dry leaves. He carried them under the old woodpile, one mouthful at a time. ' +
      'Soon he had a soft, warm nest. Pip also ate a lot of beetles and worms, because a hedgehog must be fat ' +
      'before its long winter sleep. When the first snow fell, Pip curled into a ball and slept until spring.',
    questions: [
      { q: 'Where did Pip make his nest?', options: ['Under the old woodpile', 'In a hollow tree', 'Under the porch'], answer: 0 },
      { q: 'What did Pip collect for the nest?', options: ['Moss', 'Dry leaves', 'Grass'], answer: 1 },
      { q: 'When did Pip wake up?', options: ['In winter', 'In autumn', 'In spring'], answer: 2 },
    ],
  },
  {
    id: 'en-l2-birdhouse',
    level: 2,
    lang: 'en',
    title: 'The Birdhouse',
    body:
      'Nina and her dad decided to build a birdhouse. They took six boards, a box of nails and a little saw. Dad ' +
      'cut the boards, and Nina hammered the nails very carefully. In the front wall they made a round hole, just ' +
      'big enough for a small bird. Nina painted the roof green. They hung the birdhouse on the old apple tree in ' +
      'the garden. Two weeks later, a pair of blue tits moved in and started to bring twigs inside.',
    questions: [
      { q: 'What colour was the roof?', options: ['Red', 'Green', 'Blue'], answer: 1 },
      { q: 'Where did they hang the birdhouse?', options: ['On the apple tree', 'On the fence', 'On the house'], answer: 0 },
      { q: 'Who moved in?', options: ['Sparrows', 'A pair of blue tits', 'A woodpecker'], answer: 1 },
    ],
  },
  {
    id: 'en-l2-mitten',
    level: 2,
    lang: 'en',
    title: 'The Lost Mitten',
    body:
      'After a long walk in the snow, Tim came home with only one mitten. It was his favourite one, knitted by his ' +
      'aunt, with a white star on it. Tim was sad. The next morning his dog Rex ran out into the yard and began to ' +
      'dig in a snowdrift near the gate. He dug and dug, and then he pulled out something red. It was the lost ' +
      'mitten! Tim hugged Rex and gave him a big biscuit.',
    questions: [
      { q: 'Who knitted the mitten?', options: ['His grandmother', 'His aunt', 'His mother'], answer: 1 },
      { q: 'What was on the mitten?', options: ['A white star', 'A snowflake', 'A heart'], answer: 0 },
      { q: 'Where did Rex find it?', options: ['Under the porch', 'In the garage', 'In a snowdrift near the gate'], answer: 2 },
    ],
  },
  {
    id: 'en-l2-sunflower',
    level: 2,
    lang: 'en',
    title: 'A Sunflower on the Windowsill',
    body:
      'In March, Kira planted three sunflower seeds in a pot of soil and put it on the windowsill. She watered them ' +
      'every second day. After a week, two green sprouts appeared, but the third seed never came up. The sprouts ' +
      'leaned towards the window, as if they wanted to see the street. Kira turned the pot every morning so they ' +
      'would grow straight. By summer, one sunflower was taller than Kira herself.',
    questions: [
      { q: 'How many seeds did Kira plant?', options: ['Two', 'Three', 'Five'], answer: 1 },
      { q: 'How many sprouts appeared?', options: ['Two', 'Three', 'One'], answer: 0 },
      { q: 'Why did Kira turn the pot?', options: ['To dry the soil', 'So the sprouts would grow straight', 'To water them'], answer: 1 },
    ],
  },

  // ---- level 3 ----
  {
    id: 'en-l3-bees',
    level: 3,
    lang: 'en',
    title: 'How Bees Make Honey',
    body:
      'A bee colony works like a small, busy town. Forager bees fly from flower to flower and drink the sweet nectar ' +
      'with their long tongues. A single bee may visit hundreds of flowers in one trip. Back at the hive, the ' +
      'forager passes the nectar to younger house bees. They chew it and spread it in thin layers inside the wax ' +
      'cells of the honeycomb. Then they fan it with their wings, so the extra water dries away. Slowly the nectar ' +
      'becomes thick, golden honey. When a cell is full, the bees close it with a lid of wax. The colony eats this ' +
      'honey in winter, when there are no flowers at all. One bee makes only about a twelfth of a teaspoon of honey ' +
      'in her whole life.',
    questions: [
      { q: 'Who takes the nectar from the foragers in the hive?', options: ['The queen', 'Younger house bees', 'The drones'], answer: 1 },
      { q: 'Why do the bees fan the nectar with their wings?', options: ['To cool the hive', 'So the extra water dries away', 'To call other bees'], answer: 1 },
      { q: 'When does the colony eat the honey?', options: ['In winter', 'In spring', 'At night'], answer: 0 },
    ],
  },
  {
    id: 'en-l3-lighthouse',
    level: 3,
    lang: 'en',
    title: 'The Lighthouse Keeper',
    body:
      'Old Martin lived alone in a lighthouse on a rocky island. Every evening, an hour before sunset, he climbed ' +
      'the one hundred and twelve steps of the spiral staircase. At the top, he cleaned the big glass lens with a ' +
      'soft cloth and lit the lamp. Its beam turned slowly over the dark sea, so that ships could see the rocks and ' +
      'sail around them. Martin was never lonely. Seagulls sat on the railing and waited for bread crumbs, and twice ' +
      'a month a boat brought him letters and fresh apples. On foggy nights he also rang a heavy bell. In the ' +
      'morning he wrote everything in a thick blue logbook: the weather, the wind, and the ships he had seen.',
    questions: [
      { q: 'How many steps did Martin climb?', options: ['One hundred and twelve', 'Ninety', 'Two hundred'], answer: 0 },
      { q: 'What did the boat bring him?', options: ['Newspapers and bread', 'Letters and fresh apples', 'Tools and paint'], answer: 1 },
      { q: 'What did Martin do on foggy nights?', options: ['Turned off the lamp', 'Went to bed early', 'Rang a heavy bell'], answer: 2 },
    ],
  },
  {
    id: 'en-l3-chess',
    level: 3,
    lang: 'en',
    title: 'The New Classmate',
    body:
      'When Arthur moved to a new town, he did not know anyone at his new school. On the first day he sat alone at ' +
      'lunch and looked at his sandwich. Then he noticed a girl at the next table with a small travel chess set. ' +
      'She was playing against herself, moving the white pieces and then the black ones. Arthur took a deep breath ' +
      'and asked if he could play. The girl, whose name was Vera, smiled and turned the board around. Arthur lost ' +
      'the first game, won the second, and the third ended in a draw. Since then they have played every Tuesday and ' +
      'Thursday in the school library. Vera says Arthur is the best opponent she has ever had.',
    questions: [
      { q: 'Who was Vera playing against at first?', options: ['Her brother', 'Herself', 'A teacher'], answer: 1 },
      { q: 'How did the third game end?', options: ['Arthur won', 'Vera won', 'In a draw'], answer: 2 },
      { q: 'Where do they play now?', options: ['In the school library', 'In the park', 'At Vera’s home'], answer: 0 },
    ],
  },
  {
    id: 'en-l3-stars',
    level: 3,
    lang: 'en',
    title: 'A Night Under the Stars',
    body:
      'In August, Lena’s family drove out of the city to look at the stars. Far from the street lights, the sky was ' +
      'so dark that Lena could see the Milky Way, a pale river of light across the sky. Her father set up a small ' +
      'telescope on the grass. First they found the Moon. Through the eyepiece, its craters looked like holes in ' +
      'grey sand. Then her father pointed the telescope at a bright yellow dot. ‘That is Saturn,’ he said. Lena ' +
      'looked and gasped: she could see a tiny ring around the planet. Later they lay on a blanket and counted ' +
      'falling stars. Lena counted eleven before she fell asleep.',
    questions: [
      { q: 'What did the craters look like?', options: ['Holes in grey sand', 'Snowy mountains', 'Dark lakes'], answer: 0 },
      { q: 'What did Lena see around Saturn?', options: ['Three moons', 'A tiny ring', 'A red cloud'], answer: 1 },
      { q: 'How many falling stars did Lena count?', options: ['Seven', 'Twenty', 'Eleven'], answer: 2 },
    ],
  },

  // ---- level 4 ----
  {
    id: 'en-l4-library',
    level: 4,
    lang: 'en',
    title: 'The Library Cat',
    body: [
      'The little library on Linden Street is older than any house around it. Its wooden floors creak, its windows ' +
        'are tall and narrow, and on cold days it smells of paper and tea. For eight years it has also had a cat. ' +
        'Her name is Margo, and nobody remembers exactly where she came from. One snowy morning the librarian simply ' +
        'found her asleep on the returns desk, and she never left.',
      'Margo has her own routine. In the morning she checks every shelf, walking slowly along the rows as if she ' +
        'were counting the books. At noon she sleeps in a basket next to the radiator. In the afternoon, when ' +
        'children come for the reading club, she chooses one lap and stays there until the story is over. The ' +
        'children bring her treats, but Margo accepts them only from the librarian. She even has her own library card.',
      'Last winter the roof began to leak, and a few old books got wet. A retired bookbinder, Mr Okafor, offered to ' +
        'help. Every Saturday he came with glue, thread and a stack of soft cardboard. He showed two teenagers how to ' +
        'dry the pages, sew loose sections and make new covers. By spring they had repaired forty-three books. Margo ' +
        'watched the whole time from the top of the cupboard, and the volunteers say she was the strictest inspector of all.',
    ].join('\n\n'),
    questions: [
      { q: 'How long has the library had a cat?', options: ['Three years', 'Eight years', 'Since it opened'], answer: 1 },
      { q: 'Where does Margo sleep at noon?', options: ['On the returns desk', 'In a basket next to the radiator', 'On top of the cupboard'], answer: 1 },
      { q: 'How many books were repaired by spring?', options: ['Forty-three', 'Twelve', 'A hundred'], answer: 0 },
    ],
  },
  {
    id: 'en-l4-hike',
    level: 4,
    lang: 'en',
    title: 'Turning Back',
    body: [
      'Our group set off for the Eagle Pass at seven in the morning. There were six of us and our guide, Irina, who ' +
        'had walked this trail more than fifty times. The sky was clear, the path was dry, and for three hours ' +
        'everything went exactly to plan. We crossed a stream on flat stones, climbed through a pine forest and ' +
        'stopped for tea at the edge of a meadow full of blue flowers.',
      'Around noon, Irina looked at the mountains to the west and grew quiet. A long grey cloud was sliding down ' +
        'the slope, and the wind suddenly turned cold. She told us that the pass was only an hour away, but that the ' +
        'weather up there would change faster than we could walk. ‘The mountain will still be here next week,’ she ' +
        'said. ‘We turn back now.’',
      'Some of us were disappointed. We had trained for a month and could almost see the top. Still, nobody argued. ' +
        'We packed up and walked down at a steady pace. Irina walked last and made sure nobody fell behind. Forty ' +
        'minutes later, the cloud covered the pass completely, and hail began to drum on our hoods. By the time we ' +
        'reached the hut at the bottom, the storm was roaring above us. That evening, drinking hot soup by the stove, ' +
        'we agreed that turning back had been the bravest decision of the trip.',
    ].join('\n\n'),
    questions: [
      { q: 'How many times had Irina walked the trail?', options: ['About ten', 'More than fifty', 'It was her first time'], answer: 1 },
      { q: 'What made Irina turn back?', options: ['Someone was tired', 'A grey cloud and a cold wind', 'The path was closed'], answer: 1 },
      { q: 'What began to drum on their hoods?', options: ['Snow', 'Rain', 'Hail'], answer: 2 },
    ],
  },
  {
    id: 'en-l4-garden',
    level: 4,
    lang: 'en',
    title: 'The Garden on the Roof',
    body: [
      'Five years ago, the roof of the apartment building on Harbour Road was just grey concrete, a few pipes and a ' +
        'lot of pigeons. Then a retired teacher on the fourth floor, Mrs Lindqvist, asked a simple question at a ' +
        'residents’ meeting: why not grow something up there?',
      'At first people laughed. The roof was windy, there was no soil, and nobody knew how much weight it could ' +
        'hold. So the residents invited an engineer. She checked the building and said the roof was strong enough ' +
        'for light wooden boxes, as long as they stood along the walls. That was enough to begin.',
      'In the first spring, twelve neighbours carried up sacks of soil and built eight boxes. They planted tomatoes, ' +
        'beans, lettuce and a lot of mint, which grew so fast that everyone took bunches home. The mint now grows in ' +
        'a box of its own, so it cannot take over the whole garden. A boy from the second floor built a rain barrel ' +
        'out of an old tank, so the garden could be watered without carrying buckets up the stairs.',
      'Today the roof has thirty boxes, two benches and a small beehive. On Saturday mornings people who once only ' +
        'nodded to each other in the lift drink tea together and argue, kindly, about the best way to grow ' +
        'strawberries. Mrs Lindqvist says the vegetables are nice, but the neighbours are the real harvest.',
    ].join('\n\n'),
    questions: [
      { q: 'Who first suggested the garden?', options: ['An engineer', 'A retired teacher', 'A boy from the second floor'], answer: 1 },
      { q: 'What did the boy build?', options: ['A bench', 'A beehive', 'A rain barrel'], answer: 2 },
      { q: 'How many boxes are on the roof today?', options: ['Thirty', 'Eight', 'Twelve'], answer: 0 },
    ],
  },
  {
    id: 'en-l4-octopus',
    level: 4,
    lang: 'en',
    title: 'Eight Arms, Three Hearts',
    body: [
      'The octopus is one of the strangest animals in the sea, and one of the cleverest. It has eight arms covered ' +
        'with suckers, and each sucker can both grip and taste. An octopus has three hearts: two pump blood through ' +
        'the gills, and the third sends it around the rest of the body. Its blood is blue, not red, because it ' +
        'carries oxygen with copper instead of iron.',
      'An octopus has no bones at all. The only hard part of its body is a small beak, like a parrot’s, so it can ' +
        'squeeze through any gap wider than that beak. In aquariums, octopuses have been seen slipping out of their ' +
        'tanks at night, visiting a neighbouring tank and returning before morning.',
      'Its skin is a living screen. Tiny sacs of colour under the surface open and close in a fraction of a second, ' +
        'so an octopus can turn from sandy brown to spotted red, or copy the pattern of a rock. Some kinds can even ' +
        'change the texture of their skin and grow little bumps that look like seaweed.',
      'Octopuses live in every ocean, from warm coral reefs to the cold deep sea. Scientists still argue about how ' +
        'an octopus thinks. Most of its nerve cells are not in its head but in its arms, which means each arm can ' +
        'partly decide for itself how to explore a shell or open a jar.',
    ].join('\n\n'),
    questions: [
      { q: 'How many hearts does an octopus have?', options: ['One', 'Two', 'Three'], answer: 2 },
      { q: 'Why is its blood blue?', options: ['It carries oxygen with copper', 'It lives in cold water', 'It eats blue fish'], answer: 0 },
      { q: 'Where are most of its nerve cells?', options: ['In its head', 'In its arms', 'In its skin'], answer: 1 },
    ],
  },
];
