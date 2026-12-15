import { $, el, S, emojiCatalogue, emojiImage } from './core.js?v=3.5.14';

/* Emoji are built from code points at runtime. Writing large literal emoji
 * arrays into source files risks silent character loss in transit. */
const unemo = hex => String.fromCodePoint(...hex.split('-').map(h => parseInt(h, 16)));

/* "codepoints searchable name" — compact, and safe to transport. */
const DATA = {
  Smileys: `1f600 grinning face happy smile,1f603 smiley happy joy,1f604 smile laugh happy,1f601 grin beam,1f606 laughing satisfied lol,1f605 sweat smile relief,1f923 rolling floor laughing rofl,1f602 joy tears laugh cry,1f642 slightly smiling,1f643 upside down silly,1fae0 melting face,1f609 wink flirt,1f60a blush pleased happy,1f607 innocent halo angel,1f970 smiling hearts love adore,1f60d heart eyes love crush,1f929 star struck starry amazed,1f618 kiss blowing heart,1f617 kissing,1f619 kiss smile,1f61a kiss blush,1f60b yum tasty tongue delicious,1f61b tongue playful,1f61c wink tongue crazy,1f92a zany crazy wild,1f61d squint tongue,1f911 money mouth rich,1f917 hugging hug,1f92d hand over mouth oops,1f92b shushing quiet secret,1f914 thinking hmm wonder,1fae1 saluting face respect,1f910 zipper mouth silent,1f928 raised eyebrow skeptical,1f610 neutral face meh,1f611 expressionless,1f636 no mouth blank,1fae5 dotted line face invisible,1f60f smirk sly,1f612 unamused annoyed,1f644 eye roll whatever,1f62c grimacing awkward,1f62e-200d-1f4a8 exhale sigh relief,1f925 lying pinocchio,1f60c relieved calm,1f614 pensive sad thoughtful,1f62a sleepy tired,1f924 drooling,1f634 sleeping zzz,1f637 mask sick ill,1f912 thermometer sick fever,1f915 head bandage hurt,1f922 nauseated sick,1f92e vomiting throw up,1f927 sneezing,1f975 hot heat sweating,1f976 cold freezing,1f974 woozy dizzy drunk,1f635 dizzy knocked out,1f92f exploding head mind blown,1f920 cowboy hat,1f973 partying celebrate tada,1f978 disguised,1f60e sunglasses cool,1f913 nerd glasses geek,1f9d0 monocle inspect,1f615 confused unsure,1fae4 diagonal mouth,1f61f worried anxious,1f641 slightly frowning,2639 frowning sad,1f62e open mouth surprise,1f62f hushed shocked,1f632 astonished wow,1f633 flushed embarrassed,1f97a pleading puppy eyes,1f979 holding back tears,1f626 frowning open mouth,1f627 anguished,1f628 fearful scared,1f630 anxious sweat cold,1f625 sad relieved disappointed,1f622 cry tear sad,1f62d sob crying loudly,1f631 scream shocked horror,1f616 confounded,1f623 persevering,1f61e disappointed sad,1f613 sweat down,1f629 weary,1f62b tired exhausted,1f971 yawning bored,1f624 triumph steam angry,1f621 rage angry pout,1f620 angry mad,1f92c swearing cursing symbols,1f608 smiling horns devil,1f47f angry horns imp,1f480 skull dead death,2620 skull crossbones,1f4a9 poop poo,1f921 clown,1f479 ogre,1f47a goblin,1f47b ghost boo,1f47d alien ufo,1f47e space invader,1f916 robot bot`,
  People: `1f44b wave hello hi bye,1f91a raised back hand,1f590 hand splayed,270b raised hand stop,1f596 vulcan spock,1faf1 rightwards hand,1faf2 leftwards hand,1faf3 palm down,1faf4 palm up,1f44c ok okay perfect,1f90c pinched fingers,1f90f pinching tiny,270c victory peace,1f91e crossed fingers luck,1faf0 hand with index finger thumb,1f91f love you gesture,1f918 rock horns metal,1f919 call me shaka,1f448 point left,1f449 point right,1f446 point up,1f595 middle finger,1f447 point down,261d index point up,1faf5 index pointing,1f44d thumbs up yes like approve,1f44e thumbs down no dislike,270a fist punch,1f44a oncoming fist bump,1f91b left fist,1f91c right fist,1f44f clap applause bravo,1f64c raising hands hooray,1faf6 heart hands,1f450 open hands,1f932 palms up together,1f91d handshake deal,1f64f pray thanks please,270d writing hand,1f485 nail polish,1f933 selfie,1f4aa muscle strong flex,1f9be mechanical arm,1f9bf mechanical leg,1f9b5 leg,1f9b6 foot,1f442 ear listen,1f443 nose smell,1f9e0 brain smart,1fac0 anatomical heart,1fac1 lungs,1f9b7 tooth,1f9b4 bone,1f440 eyes look see,1f441 eye,1f445 tongue,1f444 mouth lips,1faf7 biting lip,1f476 baby,1f9d2 child kid,1f466 boy,1f467 girl,1f9d1 person adult,1f471 blond person,1f468 man,1f469 woman,1f9d3 older person,1f474 old man,1f475 old woman,1f64d frowning person,1f64e pouting,1f645 no gesture stop,1f646 ok gesture,1f481 tipping hand information,1f64b raising hand volunteer,1f9cf deaf person,1f647 bow respect,1f926 facepalm,1f937 shrug dunno,1f9d1-200d-2695 health worker,1f9d1-200d-1f393 student,1f9d1-200d-1f3eb teacher,1f9d1-200d-2696 judge,1f9d1-200d-1f33e farmer,1f9d1-200d-1f373 cook chef,1f9d1-200d-1f527 mechanic,1f9d1-200d-1f3ed factory worker,1f9d1-200d-1f4bc office worker,1f9d1-200d-1f52c scientist,1f9d1-200d-1f4bb technologist developer coder,1f9d1-200d-1f3a4 singer,1f9d1-200d-1f3a8 artist,1f9d1-200d-2708 pilot,1f9d1-200d-1f680 astronaut,1f9d1-200d-1f692 firefighter,1f46e police officer,1f575 detective,1f482 guard,1f977 ninja,1f477 construction worker,1fac5 person with crown,1f934 prince,1f478 princess,1f473 person turban,1f472 person gua pi mao,1f9d5 woman headscarf,1f935 person tuxedo,1f470 person veil bride,1fac4 pregnant person,1f931 breast feeding,1f47c baby angel,1f385 santa claus,1f936 mrs claus,1f9b8 superhero,1f9b9 supervillain,1f9d9 mage wizard,1f9da fairy,1f9db vampire,1f9dc merperson,1f9dd elf,1f9de genie,1f9df zombie,1f9cc troll,1f486 massage,1f487 haircut,1f6b6 walking,1f9cd standing,1f9ce kneeling,1f3c3 running run,1f483 dancing woman,1f57a man dancing,1f574 levitate,1f46f bunny ears party,1f9d6 sauna,1f9d7 climbing,1f93a fencing,1f3c7 horse racing,26f7 skier,1f3c2 snowboarder,1f3cc golf,1f3c4 surfing,1f6a3 rowing,1f3ca swimming,26f9 basketball,1f3cb weightlifting,1f6b4 biking,1f6b5 mountain biking,1f938 cartwheel,1f93c wrestling,1f93d water polo,1f93e handball,1f939 juggling,1f9d8 yoga meditation,1f6c0 bath,1f6cc sleeping in bed,1f46d holding hands,1f46b couple,1f48f kiss couple,1f491 couple heart,1f46a family,1f5e3 speaking head,1f464 bust silhouette,1f465 busts silhouette,1fac2 people hugging,1f463 footprints`,
  Animals: `1f435 monkey face,1f412 monkey,1f98d gorilla,1f9a7 orangutan,1f436 dog face puppy,1f415 dog,1f9ae guide dog,1f415-200d-1f9ba service dog,1f429 poodle,1f43a wolf,1f98a fox,1f99d raccoon,1f431 cat face kitty,1f408 cat,1f408-200d-2b1b black cat,1f981 lion,1f42f tiger face,1f405 tiger,1f406 leopard,1f434 horse face,1face moose,1facf donkey,1f40e horse racing,1f984 unicorn,1f993 zebra,1f98c deer,1f9ac bison,1f42e cow face,1f402 ox,1f403 water buffalo,1f404 cow,1f437 pig face,1f416 pig,1f417 boar,1f43d pig nose,1f40f ram,1f411 sheep ewe,1f410 goat,1f42a camel,1f42b two hump camel,1f999 llama,1f992 giraffe,1f418 elephant,1f9a3 mammoth,1f98f rhinoceros,1f99b hippopotamus,1f42d mouse face,1f401 mouse,1f400 rat,1f439 hamster,1f430 rabbit face bunny,1f407 rabbit,1f43f chipmunk,1f9ab beaver,1f994 hedgehog,1f987 bat,1f43b bear,1f43b-200d-2744 polar bear,1f428 koala,1f43c panda,1f9a5 sloth,1f9a6 otter,1f9a8 skunk,1f998 kangaroo,1f9a1 badger,1f43e paw prints,1f983 turkey,1f414 chicken,1f413 rooster,1f423 hatching chick,1f424 baby chick,1f425 front chick,1f426 bird,1f427 penguin,1f54a dove peace,1f985 eagle,1f986 duck,1f9a2 swan,1f989 owl,1f9a4 dodo,1fab6 feather,1f9a9 flamingo,1f99a peacock,1f99c parrot,1fabd wing,1f426-200d-2b1b black bird,1faba goose,1f438 frog,1f40a crocodile,1f422 turtle,1f98e lizard,1f40d snake,1f432 dragon face,1f409 dragon,1f995 sauropod dinosaur,1f996 t rex,1f433 spouting whale,1f40b whale,1f42c dolphin,1f9ad seal,1f41f fish,1f420 tropical fish,1f421 blowfish,1f988 shark,1f419 octopus,1f41a spiral shell,1fab8 coral,1fabc jellyfish,1f40c snail,1f98b butterfly,1f41b bug,1f41c ant,1f41d bee honeybee,1fab2 beetle,1f41e ladybug,1f997 cricket,1fab3 cockroach,1f577 spider,1f578 spider web,1f982 scorpion,1f99f mosquito,1fab0 fly,1fab1 worm,1f9a0 microbe,1f490 bouquet flowers,1f338 cherry blossom,1f4ae white flower,1fab7 lotus,1f3f5 rosette,1f339 rose,1f940 wilted flower,1f33a hibiscus,1f33b sunflower,1f33c blossom,1f337 tulip,1fabb hyacinth,1f331 seedling,1fab4 potted plant,1f332 evergreen tree,1f333 deciduous tree,1f334 palm tree,1f335 cactus,1f33e sheaf rice,1f33f herb,2618 shamrock,1f340 four leaf clover luck,1f341 maple leaf,1f342 fallen leaf,1f343 leaf fluttering,1fab9 empty nest,1faba nest with eggs,1f344 mushroom`,
  Food: `1f347 grapes,1f348 melon,1f349 watermelon,1f34a tangerine orange,1f34b lemon,1f34c banana,1f34d pineapple,1f96d mango,1f34e red apple,1f34f green apple,1f350 pear,1f351 peach,1f352 cherries,1f353 strawberry,1fad0 blueberries,1f95d kiwi,1f345 tomato,1fad2 olive,1f965 coconut,1f951 avocado,1f346 eggplant aubergine,1f954 potato,1f955 carrot,1f33d corn,1f336 hot pepper chili,1fad1 bell pepper,1f952 cucumber,1f96c leafy green,1f966 broccoli,1f9c4 garlic,1f9c5 onion,1f95c peanuts,1fad8 beans,1f330 chestnut,1fada ginger root,1fadb pea pod,1f344-200d-1f7eb brown mushroom,1f35e bread,1f950 croissant,1f956 baguette,1fad3 flatbread,1f968 pretzel,1f96f bagel,1f95e pancakes,1f9c7 waffle,1f9c0 cheese,1f356 meat on bone,1f357 poultry leg,1f969 cut of meat steak,1f953 bacon,1f354 hamburger burger,1f35f french fries,1f355 pizza,1f32d hot dog,1f96a sandwich,1f32e taco,1f32f burrito,1fad4 tamale,1f959 stuffed flatbread,1f9c6 falafel,1f95a egg,1f373 cooking fried egg,1f958 shallow pan food,1f372 pot of food stew,1fad5 fondue,1f963 bowl with spoon,1f957 green salad,1f37f popcorn,1f9c8 butter,1f9c2 salt,1f96b canned food,1f371 bento box,1f358 rice cracker,1f359 rice ball,1f35a cooked rice,1f35b curry rice,1f35c steaming bowl ramen noodles,1f35d spaghetti pasta,1f360 roasted sweet potato,1f362 oden,1f363 sushi,1f364 fried shrimp,1f365 fish cake,1f96e moon cake,1f361 dango,1f95f dumpling,1f960 fortune cookie,1f961 takeout box,1f980 crab,1f99e lobster,1f990 shrimp,1f991 squid,1f9aa oyster,1f366 soft ice cream,1f367 shaved ice,1f368 ice cream,1f369 doughnut donut,1f36a cookie,1f382 birthday cake,1f370 shortcake cake,1f9c1 cupcake,1f967 pie,1f36b chocolate bar,1f36c candy,1f36d lollipop,1f36e custard pudding,1f36f honey pot,1f37c baby bottle,1f95b glass of milk,2615 hot beverage coffee tea,1fad6 teapot,1f375 teacup,1f376 sake,1f37e bottle popping cork,1f377 wine glass,1f378 cocktail,1f379 tropical drink,1f37a beer mug,1f37b clinking beers cheers,1f942 clinking glasses cheers,1f943 tumbler glass whisky,1fad7 pouring liquid,1f964 cup with straw,1f9cb bubble tea boba,1f9c3 beverage box juice,1f9c9 mate,1f9ca ice cube,1f962 chopsticks,1f37d plate cutlery,1f374 fork and knife,1f944 spoon,1f52a kitchen knife,1fad9 jar,1f3fa amphora`,
  Activity: `1f383 jack o lantern halloween,1f384 christmas tree,1f386 fireworks,1f387 sparkler,1f9e8 firecracker,2728 sparkles shiny,1f388 balloon,1f389 party popper tada celebrate,1f38a confetti ball,1f38b tanabata tree,1f38d pine decoration,1f38e japanese dolls,1f38f carp streamer,1f390 wind chime,1f391 moon viewing,1f9e7 red envelope,1f380 ribbon bow,1f381 wrapped gift present,1f397 reminder ribbon,1f39f admission tickets,1f3ab ticket,1f396 military medal,1f3c6 trophy win,1f3c5 sports medal,1f947 first place gold,1f948 second place silver,1f949 third place bronze,26bd soccer ball football,26be baseball,1f94e softball,1f3c0 basketball,1f3d0 volleyball,1f3c8 american football,1f3c9 rugby,1f3be tennis,1f94f flying disc frisbee,1f3b3 bowling,1f3cf cricket game,1f3d1 field hockey,1f3d2 ice hockey,1f94d lacrosse,1f3d3 ping pong table tennis,1f3f8 badminton,1f94a boxing glove,1f94b martial arts uniform,1f945 goal net,26f3 flag in hole golf,26f8 ice skate,1f3a3 fishing pole,1f93f diving mask,1f3bd running shirt,1f3bf skis,1f6f7 sled,1f94c curling stone,1f3af direct hit bullseye dart,1fa80 yo yo,1fa81 kite,1f52b water pistol,1f3b1 pool 8 ball,1f52e crystal ball,1fa84 magic wand,1f9ff nazar amulet,1faac hamsa,1f3ae video game controller,1f579 joystick,1f3b0 slot machine,1f3b2 game die dice,1f9e9 puzzle piece jigsaw,1f9f8 teddy bear,1fa85 pinata,1faa9 mirror ball disco,1fa86 nesting dolls,2660 spade suit,2665 heart suit,2666 diamond suit,2663 club suit,265f chess pawn,1f0cf joker card,1f004 mahjong red dragon,1f3b4 flower playing cards,1f3ad performing arts theatre,1f5bc framed picture,1f3a8 artist palette,1f9f5 thread,1faa1 sewing needle,1f9f6 yarn,1faa2 knot`,
  Travel: `1f30d globe europe africa,1f30e globe americas,1f30f globe asia australia,1f310 globe meridians internet,1f5fa world map,1f5fe map japan,1f9ed compass,1f3d4 snow capped mountain,26f0 mountain,1f30b volcano,1f5fb mount fuji,1f3d5 camping,1f3d6 beach umbrella,1f3dc desert,1f3dd desert island,1f3de national park,1f3df stadium,1f3db classical building,1f3d7 building construction,1f9f1 brick,1faa8 rock,1fab5 wood,1f6d6 hut,1f3d8 houses,1f3da derelict house,1f3e0 house home,1f3e1 house garden,1f3e2 office building,1f3e3 japanese post office,1f3e4 post office,1f3e5 hospital,1f3e6 bank,1f3e8 hotel,1f3e9 love hotel,1f3ea convenience store,1f3eb school,1f3ec department store,1f3ed factory,1f3ef japanese castle,1f3f0 castle,1f492 wedding,1f5fc tokyo tower,1f5fd statue of liberty,26ea church,1f54c mosque,1f6d5 hindu temple,1f54d synagogue,26e9 shinto shrine,1f54b kaaba,26f2 fountain,26fa tent,1f301 foggy,1f303 night stars,1f3d9 cityscape,1f304 sunrise mountains,1f305 sunrise,1f306 cityscape dusk,1f307 sunset,1f309 bridge at night,2668 hot springs,1f3a0 carousel horse,1f6dd playground slide,1f3a1 ferris wheel,1f3a2 roller coaster,1f488 barber pole,1f3aa circus tent,1f682 locomotive,1f683 railway car,1f684 high speed train,1f685 bullet train,1f686 train,1f687 metro,1f688 light rail,1f689 station,1f68a tram,1f69d monorail,1f69e mountain railway,1f68b tram car,1f68c bus,1f68d oncoming bus,1f68e trolleybus,1f690 minibus,1f691 ambulance,1f692 fire engine,1f693 police car,1f694 oncoming police car,1f695 taxi,1f696 oncoming taxi,1f697 car automobile,1f698 oncoming automobile,1f699 sport utility vehicle,1f6fb pickup truck,1f69a delivery truck,1f69b articulated lorry,1f69c tractor,1f3ce racing car,1f3cd motorcycle,1f6f5 motor scooter,1f9bd manual wheelchair,1f9bc motorized wheelchair,1f6fa auto rickshaw,1f6b2 bicycle bike,1f6f4 kick scooter,1f6f9 skateboard,1f6fc roller skate,1f68f bus stop,1f6e3 motorway,1f6e4 railway track,1f6e2 oil drum,26fd fuel pump,1f6de wheel,1f6a8 police car light siren,1f6a5 horizontal traffic light,1f6a6 vertical traffic light,1f6d1 stop sign,1f6a7 construction,2693 anchor,1f6df ring buoy,26f5 sailboat,1f6f6 canoe,1f6a4 speedboat,1f6f3 passenger ship,26f4 ferry,1f6e5 motor boat,1f6a2 ship,2708 airplane,1f6e9 small airplane,1f6eb airplane departure,1f6ec airplane arrival,1fa82 parachute,1f4ba seat,1f681 helicopter,1f69f suspension railway,1f6a0 mountain cableway,1f6a1 aerial tramway,1f6f0 satellite,1f680 rocket launch,1f6f8 flying saucer ufo,1f6ce bellhop bell,1f9f3 luggage,231b hourglass done,23f3 hourglass flowing,231a watch,23f0 alarm clock,23f1 stopwatch,23f2 timer clock,1f570 mantelpiece clock,1f55b twelve oclock,1f567 twelve thirty,1f311 new moon,1f312 waxing crescent moon,1f313 first quarter moon,1f314 waxing gibbous moon,1f315 full moon,1f316 waning gibbous moon,1f317 last quarter moon,1f318 waning crescent moon,1f319 crescent moon,1f31a new moon face,1f31b first quarter face,1f31c last quarter face,1f321 thermometer,2600 sun,1f31d full moon face,1f31e sun with face,1fa90 ringed planet saturn,2b50 star,1f31f glowing star,1f320 shooting star,1f30c milky way galaxy,2601 cloud,26c5 sun behind cloud,26c8 cloud lightning,1f324 sun small cloud,1f325 sun large cloud,1f326 sun rain cloud,1f327 cloud rain,1f328 cloud snow,1f329 cloud lightning,1f32a tornado,1f32b fog,1f32c wind face,1f300 cyclone,1f308 rainbow,1f302 closed umbrella,2602 umbrella,2614 umbrella rain drops,26f1 umbrella on ground,26a1 high voltage lightning zap,2744 snowflake,2603 snowman,26c4 snowman without snow,2604 comet,1f525 fire flame hot,1f4a7 droplet water,1f30a water wave`,
  Objects: `1f453 glasses eyewear,1f576 sunglasses,1f97d goggles,1f97c lab coat,1f9ba safety vest,1f454 necktie,1f455 t shirt,1f456 jeans,1f9e3 scarf,1f9e4 gloves,1f9e5 coat,1f9e6 socks,1f457 dress,1f458 kimono,1f97b sari,1fa71 one piece swimsuit,1fa72 briefs,1fa73 shorts,1f459 bikini,1f45a womans clothes,1f45b purse,1f45c handbag,1f45d clutch bag,1f6cd shopping bags,1f392 backpack,1fa74 thong sandal,1f45e mans shoe,1f45f running shoe sneaker,1f97e hiking boot,1f97f flat shoe,1f460 high heel,1f461 womans sandal,1fa70 ballet shoes,1f462 womans boot,1faae hair pick,1f451 crown king queen,1f452 womans hat,1f3a9 top hat,1f393 graduation cap,1f9e2 billed cap,1fa96 military helmet,26d1 rescue worker helmet,1f4ff prayer beads,1f484 lipstick,1f48d ring,1f48e gem stone diamond,1f507 muted speaker,1f508 speaker low,1f509 speaker medium,1f50a speaker loud,1f4e2 loudspeaker,1f4e3 megaphone,1f4ef postal horn,1f514 bell notification,1f515 bell slash muted,1f3bc musical score,1f3b5 musical note,1f3b6 musical notes,1f399 studio microphone,1f39a level slider,1f39b control knobs,1f3a4 microphone sing,1f3a7 headphone,1f4fb radio,1f3b7 saxophone,1fa97 accordion,1f3b8 guitar,1f3b9 musical keyboard piano,1f3ba trumpet,1f3bb violin,1fa95 banjo,1f941 drum,1fa98 long drum,1f4f1 mobile phone,1f4f2 mobile phone arrow,260e telephone,1f4de telephone receiver,1f4df pager,1f4e0 fax machine,1f50b battery,1faab low battery,1f50c electric plug,1f4bb laptop computer,1f5a5 desktop computer,1f5a8 printer,2328 keyboard,1f5b1 computer mouse,1f5b2 trackball,1f4bd computer disk,1f4be floppy disk,1f4bf optical disk cd,1f4c0 dvd,1f9ee abacus,1f3a5 movie camera,1f39e film frames,1f4fd film projector,1f3ac clapper board,1f4fa television tv,1f4f7 camera,1f4f8 camera flash,1f4f9 video camera,1f4fc videocassette,1f50d magnifying glass left search,1f50e magnifying glass right search,1f56f candle,1f4a1 light bulb idea,1f526 flashlight,1f3ee red paper lantern,1fa94 diya lamp,1f4d4 notebook decorative cover,1f4d5 closed book,1f4d6 open book,1f4d7 green book,1f4d8 blue book,1f4d9 orange book,1f4da books library,1f4d3 notebook,1f4d2 ledger,1f4c3 page with curl,1f4dc scroll,1f4c4 page facing up,1f4f0 newspaper,1f5de rolled up newspaper,1f4d1 bookmark tabs,1f516 bookmark,1f3f7 label,1f4b0 money bag,1fa99 coin,1f4b4 yen banknote,1f4b5 dollar banknote,1f4b6 euro banknote,1f4b7 pound banknote,1f4b8 money with wings,1f4b3 credit card,1f9fe receipt,1f4b9 chart increasing yen,2709 envelope,1f4e7 e mail,1f4e8 incoming envelope,1f4e9 envelope arrow,1f4e4 outbox tray,1f4e5 inbox tray,1f4e6 package box,1f4eb closed mailbox flag,1f4ea mailbox lowered,1f4ec open mailbox flag,1f4ed mailbox no mail,1f4ee postbox,1f5f3 ballot box,270f pencil,2712 black nib,1f58b fountain pen,1f58a pen,1f58c paintbrush,1f58d crayon,1f4dd memo note,1f4bc briefcase,1f4c1 file folder,1f4c2 open file folder,1f5c2 card index dividers,1f4c5 calendar date,1f4c6 tear off calendar,1f5d2 spiral notepad,1f5d3 spiral calendar,1f4c7 card index,1f4c8 chart increasing,1f4c9 chart decreasing,1f4ca bar chart,1f4cb clipboard,1f4cc pushpin,1f4cd round pushpin,1f4ce paperclip,1f587 linked paperclips,1f4cf straight ruler,1f4d0 triangular ruler,2702 scissors,1f5c3 card file box,1f5c4 file cabinet,1f5d1 wastebasket trash,1f512 locked lock,1f513 unlocked,1f50f locked with pen,1f510 locked with key,1f511 key,1f5dd old key,1f528 hammer,1fa93 axe,26cf pick,2692 hammer and pick,1f6e0 hammer and wrench,1f5e1 dagger,2694 crossed swords,1f52b pistol gun,1fa83 boomerang,1f3f9 bow and arrow,1f6e1 shield,1fa9a carpentry saw,1f527 wrench,1fa9b screwdriver,1f529 nut and bolt,2699 gear settings,1f5dc clamp,2696 balance scale,1f9af white cane,1f517 link,26d3 chains,1fa9d hook,1f9f0 toolbox,1f9f2 magnet,1fa9c ladder,2697 alembic,1f9ea test tube,1f9eb petri dish,1f9ec dna,1f52c microscope,1f52d telescope,1f4e1 satellite antenna,1f489 syringe,1fa78 drop of blood,1f48a pill,1fa79 adhesive bandage,1fa7c crutch,1fa7a stethoscope,1fa7b x ray,1f6aa door,1f6d7 elevator,1fa9e mirror,1fa9f window,1f6cf bed,1f6cb couch and lamp,1fa91 chair,1f6bd toilet,1faa0 plunger,1f6bf shower,1f6c1 bathtub,1faa4 mouse trap,1fa92 razor,1f9f4 lotion bottle,1f9f7 safety pin,1f9f9 broom,1f9fa basket,1f9fb roll of paper,1faa3 bucket,1f9fc soap,1fae7 bubbles,1faa5 toothbrush,1f9fd sponge,1f9ef fire extinguisher,1f6d2 shopping cart,1f6ac cigarette,26b0 coffin,1faa6 headstone,26b1 funeral urn,1f9ff nazar,1faac hamsa,1f5ff moai,1faa7 placard,1faaa identification card`,
  Symbols: `1f3e7 atm sign,1f6ae litter in bin,1f6b0 potable water,267f wheelchair symbol,1f6b9 mens room,1f6ba womens room,1f6bb restroom,1f6bc baby symbol,1f6be water closet,1f6c2 passport control,1f6c3 customs,1f6c4 baggage claim,1f6c5 left luggage,26a0 warning,1f6b8 children crossing,26d4 no entry,1f6ab prohibited,1f6b3 no bicycles,1f6ad no smoking,1f6af no littering,1f6b1 non potable water,1f6b7 no pedestrians,1f4f5 no mobile phones,1f51e no one under eighteen,2622 radioactive,2623 biohazard,2b06 up arrow,2197 up right arrow,27a1 right arrow,2198 down right arrow,2b07 down arrow,2199 down left arrow,2b05 left arrow,2196 up left arrow,2195 up down arrow,2194 left right arrow,21a9 right arrow curving left,21aa left arrow curving right,2934 right arrow curving up,2935 right arrow curving down,1f503 clockwise arrows refresh,1f504 counterclockwise arrows,1f519 back arrow,1f51a end arrow,1f51b on arrow,1f51c soon arrow,1f51d top arrow,1f6d0 place of worship,269b atom symbol,1f549 om,2721 star of david,2638 wheel of dharma,262f yin yang,271d latin cross,2626 orthodox cross,262a star and crescent,262e peace symbol,1f54e menorah,1f52f dotted six pointed star,1faaf low battery,2648 aries,2649 taurus,264a gemini,264b cancer,264c leo,264d virgo,264e libra,264f scorpio,2650 sagittarius,2651 capricorn,2652 aquarius,2653 pisces,26ce ophiuchus,1f500 shuffle tracks,1f501 repeat,1f502 repeat single,25b6 play button,23e9 fast forward,23ed next track,23ef play pause,25c0 reverse button,23ea fast reverse,23ee last track,1f53c upwards button,23eb fast up,1f53d downwards button,23ec fast down,23f8 pause button,23f9 stop button,23fa record button,23cf eject button,1f3a6 cinema,1f505 dim button,1f506 bright button,1f4f6 antenna bars,1f6dc wireless wifi,1f4f3 vibration mode,1f4f4 mobile phone off,2640 female sign,2642 male sign,26a7 transgender symbol,2716 multiply,2795 plus,2796 minus,2797 divide,1f7f0 heavy equals sign,267e infinity,203c double exclamation,2049 exclamation question,2753 question mark,2754 white question mark,2755 white exclamation mark,2757 exclamation mark,3030 wavy dash,1f4b1 currency exchange,1f4b2 heavy dollar sign,2695 medical symbol,267b recycling symbol,269c fleur de lis,1f531 trident emblem,1f4db name badge,1f530 japanese beginner,2b55 hollow red circle,2705 check mark button,2611 check box with check,2714 check mark,274c cross mark,274e cross mark button,27b0 curly loop,27bf double curly loop,303d part alternation mark,2733 eight spoked asterisk,2734 eight pointed star,2747 sparkle,00a9 copyright,00ae registered,2122 trade mark,0023-fe0f-20e3 keycap hash,002a-fe0f-20e3 keycap asterisk,0030-fe0f-20e3 keycap zero,0031-fe0f-20e3 keycap one,0032-fe0f-20e3 keycap two,0033-fe0f-20e3 keycap three,0034-fe0f-20e3 keycap four,0035-fe0f-20e3 keycap five,0036-fe0f-20e3 keycap six,0037-fe0f-20e3 keycap seven,0038-fe0f-20e3 keycap eight,0039-fe0f-20e3 keycap nine,1f51f keycap ten,1f520 input latin uppercase,1f521 input latin lowercase,1f522 input numbers,1f523 input symbols,1f524 input latin letters,1f170 a button blood type,1f18e ab button blood type,1f171 b button blood type,1f191 cl button,1f192 cool button,1f193 free button,2139 information,1f194 id button,24c2 circled m,1f195 new button,1f196 ng button,1f17e o button blood type,1f197 ok button,1f17f p button,1f198 sos button,1f199 up button,1f19a vs button,1f201 japanese here,1f202 japanese service charge,1f237 japanese monthly amount,1f236 japanese not free of charge,1f22f japanese reserved,1f250 japanese bargain,1f239 japanese discount,1f21a japanese free of charge,1f232 japanese prohibited,1f251 japanese acceptable,1f238 japanese application,1f234 japanese passing grade,1f233 japanese vacancy,3297 japanese congratulations,3299 japanese secret,1f23a japanese open for business,1f235 japanese no vacancy,1f534 red circle,1f7e0 orange circle,1f7e1 yellow circle,1f7e2 green circle,1f535 blue circle,1f7e3 purple circle,1f7e4 brown circle,26ab black circle,26aa white circle,1f7e5 red square,1f7e7 orange square,1f7e8 yellow square,1f7e9 green square,1f7e6 blue square,1f7ea purple square,1f7eb brown square,2b1b black large square,2b1c white large square,25fc black medium square,25fb white medium square,25fe black medium small square,25fd white medium small square,25aa black small square,25ab white small square,1f536 large orange diamond,1f537 large blue diamond,1f538 small orange diamond,1f539 small blue diamond,1f53a red triangle pointed up,1f53b red triangle pointed down,1f4a0 diamond with a dot,1f518 radio button,1f533 white square button,1f532 black square button`,
  Hearts: `2764 red heart love,1fa77 pink heart,1f9e1 orange heart,1f49b yellow heart,1f49a green heart,1f499 blue heart,1fa75 light blue heart,1f49c purple heart,1f90e brown heart,1f5a4 black heart,1fa76 grey heart,1f90d white heart,1f494 broken heart,2764-fe0f-200d-1fa79 mending heart,2764-fe0f-200d-1f525 heart on fire,1f495 two hearts,1f49e revolving hearts,1f493 beating heart heartbeat,1f497 growing heart heartpulse,1f496 sparkling heart,1f498 heart with arrow cupid,1f49d heart with ribbon gift,1f49f heart decoration,262e peace,2763 heart exclamation,1f48c love letter,1f48b kiss mark,1f48d ring,1f48e gem,1f490 bouquet,1f492 wedding,1f491 couple with heart,1f48f kiss,1f498 cupid,1f496 sparkle heart,1f4af hundred points perfect,1f4a2 anger symbol,1f4a5 collision boom,1f4ab dizzy star,1f4a6 sweat droplets,1f4a8 dashing away,1f573 hole,1f4a3 bomb,1f4ac speech balloon,1f441-fe0f-200d-1f5e8 eye in speech bubble,1f5e8 left speech bubble,1f5ef right anger bubble,1f4ad thought balloon,1f4a4 zzz sleep`,
};

export const CATEGORIES = Object.keys(DATA);
export const CAT_ICONS = {
  Smileys: 0x1f600, People: 0x1f44b, Animals: 0x1f43b, Food: 0x1f354,
  Activity: 0x26bd, Travel: 0x1f680, Objects: 0x1f4a1, Symbols: 0x2764, Hearts: 0x1f49c,
};

/** [{char, name, cat}] built once. */
export const ALL = [];
for (const [cat, list] of Object.entries(DATA)) {
  for (const entry of list.split(',')) {
    const [hex, ...nameParts] = entry.trim().split(' ');
    if (!hex) continue;
    try {
      ALL.push({ char: unemo(hex), name: nameParts.join(' '), cat });
    } catch { /* skip malformed */ }
  }
}

export const QUICK = ['2764', '1f602', '1f525', '1f44d', '1f389', '1f62e', '1f622', '1f44f']
  .map(unemo);

const RECENT_KEY = 'quasar.recentEmoji';
function recents() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}
export function rememberEmoji(char) {
  const list = recents().filter(c => c !== char);
  list.unshift(char);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 32))); } catch { /* ignore */ }
}

let pickerFor = null;
let activeCat = 'Smileys';

/** Open the picker anchored to a button. onPick receives the emoji string. */
export function openEmojiPicker(anchor, onPick) {
  const picker = $('#emojiPicker');
  if (pickerFor === anchor && !picker.classList.contains('hidden')) {
    closeEmojiPicker();
    return;
  }
  pickerFor = anchor;
  picker.textContent = '';
  picker.classList.remove('hidden');

  const search = el('input', { type: 'text', placeholder: 'Search emoji…', 'aria-label': 'Search emoji' });
  const closeBtn = el('button', {
    class: 'ep-close', type: 'button', 'aria-label': 'Close emoji picker',
    onclick: () => closeEmojiPicker(),
  }, String.fromCodePoint(0x2715));
  const searchWrap = el('div', { class: 'ep-search' }, search, closeBtn);
  const tabs = el('div', { class: 'ep-tabs' });
  const grid = el('div', { class: 'ep-grid' });

  const choose = char => { rememberEmoji(char); onPick(char); closeEmojiPicker(); };

  const renderGrid = (query = '') => {
    grid.textContent = '';
    const q = query.trim().toLowerCase();
    const custom = emojiCatalogue();          // BOOST: emoji from every chat
    if (q) {
      const hits = ALL.filter(e => e.name.includes(q)).slice(0, 160);
      if (custom.length) {
        for (const e of custom.filter(e => e.name.includes(q))) {
          grid.append(el('button', {
            class: 'ep-emoji', title: ':' + e.name + ':',
            onclick: () => { onPick(`:${e.name}:`); closeEmojiPicker(); },
          }, emojiImage(e)));
        }
      }
      if (!hits.length && !grid.children.length) {
        grid.append(el('div', { class: 'ep-empty', text: 'No emoji found' }));
        return;
      }
      for (const e of hits) {
        grid.append(el('button', { class: 'ep-emoji', title: e.name, onclick: () => choose(e.char) }, e.char));
      }
      return;
    }

    const recent = recents();
    if (recent.length) {
      grid.append(el('div', { class: 'ep-cat', text: 'Frequently used' }));
      for (const char of recent.slice(0, 16)) {
        grid.append(el('button', { class: 'ep-emoji', onclick: () => choose(char) }, char));
      }
    }
    if (custom.length) {
      const mine = new Set((S.emoji || []).map(e => e.name));
      grid.append(el('div', { class: 'ep-cat', text: mine.size ? 'This chat' : 'Custom emoji' }));
      const others = custom.filter(e => !mine.has(e.name));
      for (const e of custom.filter(e => mine.has(e.name))) {
        grid.append(el('button', {
          class: 'ep-emoji', title: ':' + e.name + ':',
          onclick: () => { onPick(`:${e.name}:`); closeEmojiPicker(); },
        }, emojiImage(e)));
      }
      if (others.length) grid.append(el('div', { class: 'ep-cat', text: 'From your other chats ✨' }));
      for (const e of others) {
        grid.append(el('button', {
          class: 'ep-emoji', title: ':' + e.name + ':',
          onclick: () => { onPick(`:${e.name}:`); closeEmojiPicker(); },
        }, emojiImage(e)));
      }
    }
    grid.append(el('div', { class: 'ep-cat', text: activeCat }));
    for (const e of ALL.filter(x => x.cat === activeCat)) {
      grid.append(el('button', { class: 'ep-emoji', title: e.name, onclick: () => choose(e.char) }, e.char));
    }
  };

  const recentTab = el('button', {
    class: 'ep-tab', title: 'Recent',
    onclick: () => { search.value = ''; activeCat = 'Smileys'; renderGrid(); },
  }, String.fromCodePoint(0x1f551));
  tabs.append(recentTab);
  for (const cat of CATEGORIES) {
    tabs.append(el('button', {
      class: 'ep-tab' + (cat === activeCat ? ' active' : ''), title: cat,
      onclick: e => {
        activeCat = cat;
        search.value = '';
        [...tabs.children].forEach(c => c.classList.remove('active'));
        e.currentTarget.classList.add('active');
        renderGrid();
        grid.scrollTop = 0;
      },
    }, String.fromCodePoint(CAT_ICONS[cat])));
  }

  search.addEventListener('input', () => renderGrid(search.value));
  picker.append(searchWrap, tabs, grid);
  renderGrid();

  positionPicker(anchor);

  // Never steal focus on a touch device: focusing the search box opens the
  // on-screen keyboard, which used to resize the window and slam the picker
  // shut before you could tap anything.
  if (!isTouchDevice()) setTimeout(() => search.focus(), 30);
}

/** Phones/tablets: no hover, or a touch screen. */
function isTouchDevice() {
  return (window.matchMedia && window.matchMedia('(hover: none)').matches)
    || (navigator.maxTouchPoints || 0) > 0;
}

/** Place the picker above the anchor, inside the *visible* viewport. */
function positionPicker(anchor) {
  const picker = $('#emojiPicker');
  if (!anchor || picker.classList.contains('hidden')) return;
  const vv = window.visualViewport;
  const vw = vv ? vv.width : window.innerWidth;
  const vh = vv ? vv.height : window.innerHeight;
  const ox = vv ? vv.offsetLeft : 0;
  const oy = vv ? vv.offsetTop : 0;
  const r = anchor.getBoundingClientRect();
  const pw = picker.offsetWidth, ph = picker.offsetHeight;
  let left = Math.min(Math.max(ox + 8, r.right - pw), ox + vw - pw - 8);
  let top = r.top - ph - 8;
  if (top < oy + 8) top = Math.min(r.bottom + 8, oy + vh - ph - 8);
  picker.style.left = Math.max(ox + 8, left) + 'px';
  picker.style.top = Math.max(oy + 8, top) + 'px';
}

export function closeEmojiPicker() {
  $('#emojiPicker').classList.add('hidden');
  pickerFor = null;
}

document.addEventListener('click', e => {
  if (!e.target.closest('#emojiPicker') && !e.target.closest('[data-emoji-anchor]')) closeEmojiPicker();
});
// A resize is usually the phone keyboard opening or the device rotating.
// Re-position the picker instead of closing it — closing here made the picker
// impossible to use on a phone.
const reflow = () => { if (pickerFor) positionPicker(pickerFor); };
window.addEventListener('resize', reflow);
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', reflow);
  window.visualViewport.addEventListener('scroll', reflow);
}

/** Find an emoji by its searchable name, for :autocomplete. */
export function searchEmoji(query, limit = 8) {
  const q = String(query).toLowerCase();
  return ALL.filter(e => e.name.split(' ').some(w => w.startsWith(q))).slice(0, limit);
}
