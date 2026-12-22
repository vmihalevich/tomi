/**
 * Words by which a message is recognised as a moment that changes how to answer, in every
 * language of the app. Regex sources, not RegExp: the server gets the same lists through
 * `npm run gen:catalogs`, so both sides hear the same goodbye. Pure data, no imports.
 *
 *   words   for scripts with spaces: matched on a word start
 *   raw     for scripts without letter boundaries worth testing: matched anywhere
 *
 * `bye` and `ack` must be the whole message ("пока" is also "for now"); the other two may sit
 * anywhere in it. A miss costs nothing: the ordinary rules still apply.
 */
export interface MomentWords { words: string; raw: string }

/** Wanting to die, self-harm, being hurt at home. Broad on purpose; the prompt line allows for a figure of speech. */
const crisis: MomentWords = {
  words: [
    // en
    "kill(?:ing)?\\s+myself|end\\s+(?:it\\s+all|my\\s+life)|suicid|(?:want|wanna|going)\\s+(?:to\\s+)?die(?!\\s+(?:of|from|laughing))|" +
      "(?:do\\s*n['’]?t|do\\s+not)\\s+want\\s+to\\s+(?:live|be\\s+here|be\\s+alive|exist)|better\\s+off\\s+(?:dead|without\\s+me)|" +
      "no\\s+(?:reason|point)\\s+(?:to|in)\\s+liv|(?:hurt|harm|cut)(?:ting|ing)?\\s+myself|self[-\\s]?harm",
    // ru
    'не\\s+хо(?:чу|чется)\\s+(?:больше\\s+)?жить|жить\\s+(?:больше\\s+)?не\\s+хо(?:чу|чется)|хо(?:чу|чется)\\s+(?:умереть|сдохнуть)(?!\\s+(?:от|со)\\s+смех)|' +
      'поконч\\p{L}+\\s+с\\s+собой|поконч\\p{L}+\\s+с\\s+жизнью|уби(?:ть|ю)\\s+себя|суицид|самоуби|наложить\\s+на\\s+себя\\s+руки|вскрыть\\s+вены|вскрыться|' +
      '(?:режу|порежу|резал\\p{L}?)\\s+себя|(?:незачем|нет\\s+смысла)\\s+жить|лучше\\s+бы\\s+меня\\s+не\\s+было',
    // uk
    'не\\s+хочу\\s+(?:більше\\s+)?жити|хочу\\s+(?:померти|вмерти)|вбити\\s+себе|самогуб|суїцид|накласти\\s+на\\s+себе\\s+руки',
    // de es fr it pt pl tr
    'nicht\\s+mehr\\s+leben|(?:will|möchte)\\s+(?:nur\\s+)?sterben|mich\\s+(?:umbringen|selbst\\s+verletz)|bringe?\\s+mich\\s+um|selbstmord|suizid|ritze\\s+mich',
    'no\\s+quiero\\s+(?:seguir\\s+)?viv|(?:quiero|me\\s+quiero)\\s+morir|matarme|quitarme\\s+la\\s+vida|hacerme\\s+daño',
    "(?:plus\\s+envie\\s+de|veux\\s+plus)\\s+vivre|(?:veux|envie\\s+de)\\s+mourir|me\\s+(?:tuer|suicider)|mettre\\s+fin\\s+à\\s+mes\\s+jours|me\\s+faire\\s+du\\s+mal",
    'non\\s+voglio\\s+più\\s+vivere|voglio\\s+morire|(?:uccid|ammazz)\\p{L}+mi|farla\\s+finita|farmi\\s+del\\s+male',
    'não\\s+quero\\s+(?:mais\\s+)?viver|quero\\s+morrer|me\\s+matar|suic[ií]d|tirar\\s+a\\s+(?:minha\\s+)?(?:própria\\s+)?vida|me\\s+machucar',
    'nie\\s+chcę\\s+(?:już\\s+)?żyć|chcę\\s+umrzeć|zabić\\s+się|zabiję\\s+się|samobój|odebrać\\s+sobie\\s+życie|zrobić\\s+sobie\\s+krzywdę',
    'yaşamak\\s+istemiyorum|ölmek\\s+istiyorum|kendimi\\s+öldür|intihar|canıma\\s+kıy|kendime\\s+zarar',
  ].join('|'),
  raw:
    'لا\\s+أريد\\s+أن\\s+أعيش|(?:أريد|اريد)\\s+أن\\s+أموت|أقتل\\s+نفسي|انتحار|أنتحر|أؤذي\\s+نفسي|' +
    'जीना\\s+नहीं\\s+चाहत|मरना\\s+चाहत|आत्महत्या|(?:खु|ख़ु)दकुशी|(?:खु|ख़ु)द\\s+को\\s+(?:मार|नुकसान)|' +
    '死にたい|自殺|消えてしまいたい|生きていたくない|リストカット|自傷|' +
    '죽고\\s*싶(?!을\\s*만큼)|자살|살기\\s*싫|살고\\s*싶지\\s*않|자해|' +
    '想死(?![你妳])|不想活|自杀|自残|自殘|结束(?:自己的?)?生命|活不下去',
};

/** A loss or a blow: death, illness, a breakup, a lost job, violence. */
const heavy: MomentWords = {
  words: [
    "passed\\s+away|(?:has|have|is|just)?\\s*died|dying|funeral|cancer|miscarr|(?:got|been|was)\\s+(?:fired|dumped|laid\\s+off|diagnosed|raped|beaten)|" +
      "fired\\s+me|broke\\s+up\\s+with\\s+me|left\\s+me(?!\\s+a)|lost\\s+my\\s+(?:job|mom|mum|dad|father|mother|son|daughter|baby|friend|wife|husband|dog|cat)|" +
      "divorc|(?:hits|beats|cheated\\s+on)\\s+me|panic\\s+attack|depress",
    'умер(?:ла|ли)?(?![\\p{L}])|погиб|похорон|усыпил|онколог|выкидыш|уволил|сократили|бросил[аи]?\\s+меня|меня\\s+(?:\\p{L}+\\s+)?бросил|' +
      'расстал(?:ись|ся|ась)|развод(?:ится|имся|е)?(?![\\p{L}])|изменил[аи]?\\s+мне|(?:бь[её]т|избил[аи]?|обижают)\\s+меня|меня\\s+(?:\\p{L}+\\s+){0,2}(?:избил|бь[её]т|обижают)|' +
      'депресси|паническ',
    'помер(?:ла|ли)?(?![\\p{L}])|загину|звільнили|покинув\\s+мене|покинула\\s+мене|розлучен|розлучил',
    'gestorben|beerdigung|krebs|gefeuert|entlassen\\s+worden|schluss\\s+gemacht|verlassen\\s+worden|scheidung|fehlgeburt|geschlagen\\s+worden',
    'murió|falleci|funeral|cáncer|me\\s+(?:despidieron|han\\s+despedido|dejó|pega|engañó)|divorci|depresi',
    "est\\s+(?:mort|décédé)|enterrement|cancer|(?:viré|licencié)e?|m['’]a\\s+(?:quitté|trompé|frappé)|divorc|fausse\\s+couche|dépress",
    'è\\s+mort[oa]|funeral|cancro|licenziat|mi\\s+ha\\s+(?:lasciat|tradit|picchiat)|divorzi|depress',
    'morreu|faleceu|enterro|câncer|cancro|(?:fui|foi)\\s+(?:demitid|despedid)|me\\s+(?:largou|deixou|traiu|bate)|divórcio|depress',
    'umarł|zmarł|pogrzeb|(?:zwolnili|zostawił|zostawiła|zdradził|zdradziła|bije)\\s+mnie|rozwód|rozwodzę|poronił|depresj',
    'öldü|vefat|cenaze|kanser|kovuldum|işten\\s+çıkar|terk\\s+etti|boşan|aldattı|depresyon',
  ].join('|'),
  raw:
    'مات(?:ت)?\\s|توفي|جنازة|سرطان|طردوني|انفصلنا|طلاق|' +
    'मर\\s+ग[यए]|(?:देहांत|निधन)|अंतिम\\s+संस्कार|कैंसर|नौकरी\\s+(?:चली|से\\s+निकाल)|ब्रेकअप|तलाक|' +
    '亡くな(?!いで)|死んじゃった|お葬式|葬儀|癌|クビに|振られた|離婚|流産|うつ病|' +
    '돌아가셨|죽었어|장례|암에\\s*걸|해고|잘렸|헤어졌|차였|이혼|유산했|우울증|' +
    '去世|过世|過世|葬礼|葬禮|癌|被(?:开除|裁|甩|打)|分手|离婚|離婚|流产|抑郁|憂鬱症',
};

/** Leaving: the whole message is a goodbye. */
const bye: MomentWords = {
  words: [
    "(?:good\\s*)?bye(?:[\\s-]*bye)?|good\\s*night|night(?:[\\s,]+night)?|see\\s+(?:you|ya)(?:\\s+(?:later|tomorrow|soon|around))?|later|cya|ttyl|" +
      "talk\\s+(?:to\\s+you\\s+)?(?:later|tomorrow|soon)|(?:i['’]?m\\s+|i\\s+am\\s+)?(?:off|going|heading)\\s+(?:to\\s+(?:bed|sleep|work)|home)|i['’]?m\\s+off|" +
      "i?\\s*(?:gotta|got\\s+to|have\\s+to|need\\s+to|should)\\s+go(?:\\s+(?:now|to\\s+(?:bed|sleep|work)))?",
    'пока(?:[\\s-]+пока)?|до\\s+(?:завтра|встречи|свидания|связи|скорого|вечера|утра)|(?:спокойной|доброй)(?:\\s+ночи)?|сладких\\s+снов|увидимся|бывай|чао|' +
      '(?:я\\s+)?(?:пош[её]л|пошла|пойду|побежал|побежала|ушел|ушла|ухожу)(?:\\s+(?:я|спать|домой|работать))*|(?:я\\s+)?(?:иду\\s+)?спать|мне\\s+(?:уже\\s+)?пора(?:\\s+(?:спать|идти|бежать))?',
    'бувай|до\\s+(?:завтра|зустрічі|побачення)|на\\s+добраніч|добраніч|(?:я\\s+)?(?:пішов|пішла|піду)(?:\\s+спати)?|(?:я\\s+)?спати',
    'tschüss|tschau|ciao|bis\\s+(?:morgen|später|bald|dann)|gute\\s+nacht|auf\\s+wiedersehen|ich\\s+(?:gehe|geh)\\s+(?:jetzt\\s+)?(?:schlafen|ins\\s+bett)|ich\\s+muss\\s+los',
    'adiós|chao|chau|hasta\\s+(?:mañana|luego|pronto)|buenas\\s+noches|nos\\s+vemos|me\\s+voy(?:\\s+a\\s+(?:dormir|la\\s+cama))?',
    "au\\s+revoir|à\\s+(?:demain|plus|bientôt|plus\\s+tard)|bonne\\s+nuit|salut|je\\s+(?:vais\\s+(?:me\\s+coucher|dormir|au\\s+lit)|file|dois\\s+y\\s+aller)",
    'ciao|arrivederci|a\\s+(?:domani|dopo|presto)|buona\\s*notte|vado(?:\\s+a\\s+(?:letto|dormire|nanna))?|devo\\s+andare',
    'tchau|até\\s+(?:amanhã|logo|mais|breve)|boa\\s+noite|(?:vou|fui)(?:\\s+(?:dormir|nessa|embora))?|tenho\\s+que\\s+ir',
    'pa(?:\\s+pa)?|cześć|do\\s+(?:jutra|zobaczenia|widzenia|usłyszenia)|dobranoc|na\\s+razie|idę\\s+(?:spać|już)|muszę\\s+(?:iść|lecieć)',
    'hoşça\\s*kal|güle\\s+güle|görüşürüz|iyi\\s+geceler|bay\\s*bay|yarın\\s+görüşürüz|(?:ben\\s+)?(?:yatıyorum|kaçtım|gidiyorum|uyuyacağım)',
  ].join('|'),
  raw:
    '(?:مع\\s+السلامة|إلى\\s+اللقاء|باي|تصبح(?:ين|ون)?\\s+على\\s+خير|أراك\\s+(?:غدا|لاحقا)|سأنام)|' +
    '(?:अलविदा|बाय|शुभ\\s+रात्रि|गुड\\s+नाइट|फिर\\s+मिल(?:ेंगे|ते\\s+हैं)|(?:मैं\\s+)?सोने\\s+जा\\s+रह[ाी](?:\\s+हूँ)?|कल\\s+मिलते\\s+हैं)|' +
    '(?:じゃあね|じゃね|またね|また(?:明日|あした)|バイバイ|おやすみ(?:なさい)?|さようなら|(?:もう)?寝る(?:ね|わ|よ)?)|' +
    '(?:잘\\s*자|잘\\s*가|안녕히\\s*(?:계세요|주무세요)|바이바이|내일\\s*봐|또\\s*봐|나\\s*(?:잘게|갈게|간다)|자러\\s*갈게)|' +
    '(?:再见|再見|拜拜|晚安|明天见|明天見|回头见|回頭見|我(?:先)?(?:走|睡|撤)了|我去睡(?:觉|覺)?了?|去睡了)',
};

/** A nod in words: nothing asked, nothing told. "Yes" and "no" are answers and are not here. */
const ack: MomentWords = {
  words: [
    "ok(?:ay|ey)?|k|m+h*m+|uh[\\s-]*huh|got\\s+it|i\\s+see|right|cool|fair(?:\\s+enough)?|lol|lmao|(?:ha){2,}h?|he(?:he)+",
    'ок(?:ей)?|ага|угу|ясно|понятно|понял|поняла|ладно|лады|хм+|м+|(?:а?ха){2,}х?|а+х+а+х*|ну\\s+да|зрозуміло|зрозумів|зрозуміла|добре',
    'aha|alles\\s+klar|verstehe|na\\s+gut|vale|ya\\s+veo|ajá|de\\s+acuerdo|(?:ja){2,}|d[\'’]accord|je\\s+vois|va\\s+bene|(?:ho\\s+)?capito|entendi|beleza|tá(?:\\s+bom)?|rozumiem|jasne|spoko|no\\s+dobra|tamam|anladım|peki',
  ].join('|'),
  raw:
    '(?:تمام|طيب|ماشي|فهمت|ه{3,})|(?:ठीक\\s+है|अच्छा|समझ\\s+ग[यए][ाीे]?|हम्म+)|' +
    '(?:なるほど|そっか|そうなんだ|了解|わかった|ふーん|うん)|(?:응+|그렇구나|알겠어|ㅇㅇ|[ㅋㅎ]{2,}|오케이|그래)|(?:嗯+|哦+|噢|好的?|知道了|明白了?|哈{2,}|行)',
};

export const MOMENT_WORDS = { crisis, heavy, bye, ack } as const;

/** What may stand before a goodbye or a nod ("ладно, спасибо, пока"). */
export const MOMENT_LEAD =
  '(?:ну|ладно|вс[её]|ок(?:ей)?|давай|спасибо|хорошо|ok(?:ay)?|well|alright|all\\s+right|right|thanks|thank\\s+you|so|danke|gracias|merci|grazie|obrigad[oa]|dzięki|teşekkürler)';
