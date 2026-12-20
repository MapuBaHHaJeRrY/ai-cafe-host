"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 8080;
const DATABASE_URL = process.env.DATABASE_URL || "";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const COOKIE_SECURE = process.env.COOKIE_SECURE === "1";
const DB_SCHEMA = (process.env.DB_SCHEMA || "").trim();
if (DB_SCHEMA && !/^[a-z][a-z0-9_]*$/.test(DB_SCHEMA)) {
  throw new Error("Invalid DB_SCHEMA (expected /^[a-z][a-z0-9_]*$/): " + DB_SCHEMA);
}
// Qualified table name: with DB_SCHEMA set, every query hits that schema even if
// a pooled connection's search_path were lost; without it, behavior is unchanged.
const qname = t => DB_SCHEMA ? `"${DB_SCHEMA}"."${t}"` : t;
async function ensureSchema(pool) {
  if (!DB_SCHEMA) return;
  const client = await pool.connect();
  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS "${DB_SCHEMA}"`);
    await client.query(`SET search_path TO "${DB_SCHEMA}", public`);
  } finally { client.release(); }
  console.log(`Using PostgreSQL schema "${DB_SCHEMA}" (shared Supabase project).`);
}

const LANGS = ["en","ru","es","de","fr","pt","it","pl","uk","zh","ja","ko"];

// ---------- default settings / knowledge / menu ----------
const DEFAULT_SETTINGS = {
  name: "Boardwalk Bistro, Virginia Beach",
  tagline: "Oceanfront cafe & kitchen on Pacific Avenue",
  hours: "Mon–Thu 8:00–21:00 · Fri–Sat 8:00–23:00 · Sun 8:00–20:00",
  address: "2100 Pacific Ave, Virginia Beach, VA",
  phone: "+1 (757) 555-0142",
  deliveryCommissionPct: 25,
  notify_email: "", resend_api_key: "", notify_webhook_url: "",
  menu: [
    { id:"m1", name:"Crab Cake Sandwich", price:18.5, desc:"Lump crab, remoulade, brioche, fries" },
    { id:"m2", name:"Boardwalk Burger", price:16.0, desc:"Smash burger, cheddar, pickles, fries" },
    { id:"m3", name:"Fish Tacos (3)", price:15.5, desc:"Grilled mahi, slaw, chipotle crema" },
    { id:"m4", name:"Vegan Buddha Bowl", price:14.0, desc:"Quinoa, roasted veg, tahini (GF)" },
    { id:"m5", name:"She-Crab Soup", price:9.5, desc:"Virginia classic, sherry cream" },
    { id:"m6", name:"Kids Chicken Tenders", price:9.0, desc:"With fries and juice" },
    { id:"m7", name:"Cold Brew / Latte", price:5.5, desc:"Local roaster beans" },
    { id:"m8", name:"Key Lime Pie", price:8.0, desc:"House-made daily" }
  ]
};

// answers[key][lang]; {hours}/{name}/{phone}/{address} placeholders
const A = {
  greeting:{en:"Hi! I'm the AI host of {name}. Ask me about hours, menu, parking, reservations or pickup — or tap a button below.",
    ru:"Здравствуйте! Я AI-хост {name}. Спросите про часы работы, меню, парковку, бронь столика или заказ навынос — или нажмите кнопку ниже.",
    es:"¡Hola! Soy el anfitrión AI de {name}. Pregúntame por horarios, menú, estacionamiento, reservas o pedidos para recoger.",
    de:"Hallo! Ich bin der AI-Host von {name}. Fragen Sie mich nach Öffnungszeiten, Speisekarte, Parken, Reservierung oder Abholung.",
    fr:"Bonjour ! Je suis l'hôte IA de {name}. Demandez-moi les horaires, le menu, le parking, les réservations ou la vente à emporter.",
    pt:"Olá! Sou o anfitrião AI do {name}. Pergunte sobre horários, cardápio, estacionamento, reservas ou retirada.",
    it:"Ciao! Sono l'host AI di {name}. Chiedimi orari, menu, parcheggio, prenotazioni o asporto.",
    pl:"Cześć! Jestem hostem AI {name}. Zapytaj o godziny, menu, parking, rezerwacje lub odbiór osobisty.",
    uk:"Вітаю! Я AI-хост {name}. Запитайте про години роботи, меню, паркування, бронювання або замовлення на винос.",
    zh:"您好！我是{name}的AI接待员。可以问我营业时间、菜单、停车、预订或自取外带。",
    ja:"こんにちは！{name}のAIホストです。営業時間、メニュー、駐車場、予約、テイクアウトについてどうぞ。",
    ko:"안녕하세요! {name}의 AI 호스트입니다. 영업시간, 메뉴, 주차, 예약, 픽업 주문을 물어보세요."},
  hours:{en:"We're open {hours}. Kitchen closes 30 minutes before close.",
    ru:"Мы открыты: {hours}. Кухня закрывается за 30 минут до закрытия.",
    es:"Abrimos: {hours}. La cocina cierra 30 minutos antes.",
    de:"Geöffnet: {hours}. Die Küche schließt 30 Minuten vorher.",
    fr:"Ouvert : {hours}. La cuisine ferme 30 minutes avant.",
    pt:"Funcionamos: {hours}. A cozinha fecha 30 minutos antes.",
    it:"Siamo aperti: {hours}. La cucina chiude 30 minuti prima.",
    pl:"Otwarte: {hours}. Kuchnia zamyka się 30 minut wcześniej.",
    uk:"Ми працюємо: {hours}. Кухня зачиняється за 30 хвилин до закриття.",
    zh:"营业时间：{hours}。厨房提前30分钟关闭。",
    ja:"営業時間：{hours}。キッチンは閉店30分前に終了します。",
    ko:"영업시간: {hours}. 주방은 마감 30분 전에 닫습니다."},
  menu:{en:"Guest favorites: Crab Cake Sandwich $18.50, She-Crab Soup $9.50, Fish Tacos $15.50 and Key Lime Pie $8. Full pickup menu is in the Pickup tab — order direct and skip delivery-app fees.",
    ru:"Хиты гостей: сэндвич с крабовыми котлетами $18.50, суп She-Crab $9.50, рыбные тако $15.50 и лаймовый пирог $8. Полное меню навынос — во вкладке Pickup: заказывайте напрямую без комиссий приложений доставки.",
    es:"Favoritos: sándwich de cangrejo $18.50, sopa She-Crab $9.50, tacos de pescado $15.50 y tarta de lima $8. Menú completo en la pestaña Pickup, sin comisiones de apps.",
    de:"Beliebt: Crab Cake Sandwich $18.50, She-Crab Soup $9.50, Fish Tacos $15.50, Key Lime Pie $8. Abholmenü im Tab Pickup — direkt bestellen, ohne Liefer-App-Gebühren.",
    fr:"Favoris : sandwich au crabe 18,50 $, soupe She-Crab 9,50 $, tacos de poisson 15,50 $, tarte au citron vert 8 $. Menu à emporter dans l'onglet Pickup, sans frais d'apps.",
    pt:"Favoritos: sanduíche de caranguejo $18.50, sopa She-Crab $9.50, tacos de peixe $15.50 e torta de limão $8. Cardápio de retirada na aba Pickup, sem taxas de apps.",
    it:"Preferiti: sandwich di granchio $18.50, zuppa She-Crab $9.50, tacos di pesce $15.50, torta al lime $8. Menu asporto nella scheda Pickup, senza commissioni delle app.",
    pl:"Ulubione: kanapka z krabem $18.50, zupa She-Crab $9.50, tacos rybne $15.50, ciasto limonkowe $8. Menu na wynos w zakładce Pickup, bez prowizji aplikacji.",
    uk:"Хіти гостей: сендвіч із крабовими котлетами $18.50, суп She-Crab $9.50, рибні тако $15.50, лаймовий пиріг $8. Меню на винос — у вкладці Pickup, без комісій застосунків доставки.",
    zh:"招牌菜：蟹肉三明治 $18.50、蟹肉浓汤 $9.50、鱼肉塔可 $15.50、青柠派 $8。自取菜单在 Pickup 标签页，直接下单免外卖平台费。",
    ja:"人気メニュー：クラブケーキサンド $18.50、シー蟹スープ $9.50、フィッシュタコス $15.50、キーライムパイ $8。Pickupタブで直接注文すれば配達アプリ手数料なし。",
    ko:"인기 메뉴: 크랩 케이크 샌드위치 $18.50, 시크랩 수프 $9.50, 피시 타코 $15.50, 키라임 파이 $8. Pickup 탭에서 직접 주문하면 배달 앱 수수료가 없습니다."},
  parking:{en:"Parking: free validated parking in the garage behind us on 21st St (2 hours with any order), plus metered spots on Pacific Ave. Show your receipt at the host stand.",
    ru:"Парковка: бесплатная валидация в гараже за нами на 21st St (2 часа при любом заказе), плюс платные места на Pacific Ave. Покажите чек на стойке хоста.",
    es:"Estacionamiento: 2 horas gratis con validación en el garaje detrás, en 21st St, con cualquier pedido. Muestra tu recibo.",
    de:"Parken: 2 Stunden gratis mit Validierung im Parkhaus hinter uns (21st St) bei jeder Bestellung. Beleg an der Rezeption zeigen.",
    fr:"Parking : 2 h gratuites avec validation au garage derrière nous, 21st St, pour toute commande. Montrez votre reçu.",
    pt:"Estacionamento: 2h grátis com validação na garagem atrás, na 21st St, com qualquer pedido. Mostre o recibo.",
    it:"Parcheggio: 2 ore gratis con convalida nel garage dietro di noi, 21st St, con qualsiasi ordine. Mostra la ricevuta.",
    pl:"Parking: 2 godziny gratis z walidacją w garażu za nami przy 21st St przy każdym zamówieniu. Pokaż paragon.",
    uk:"Паркування: 2 години безкоштовно з валідацією в гаражі за нами на 21st St за будь-якого замовлення. Покажіть чек.",
    zh:"停车：21st St后方停车场消费可免费停2小时（凭收据验证），Pacific Ave也有路边车位。",
    ja:"駐車場：裏手21st Stのガレージで注文時に2時間無料（レシート提示）。Pacific Aveにも路上駐車あり。",
    ko:"주차: 뒤편 21st St 주차장에서 주문 시 2시간 무료(영수증 확인), Pacific Ave 노상 주차도 있습니다."},
  dietary:{en:"Yes — we have gluten-free options (Buddha Bowl, grilled fish, GF buns) and vegan dishes. Tell us about allergies in the reservation notes and the kitchen will take care of you.",
    ru:"Да — есть безглютеновые блюда (Buddha Bowl, рыба гриль, GF-булочки) и веганские позиции. Укажите аллергии в комментарии к брони, кухня всё учтёт.",
    es:"Sí: opciones sin gluten y veganas. Indica alergias en la reserva y la cocina se encarga.",
    de:"Ja — glutenfreie und vegane Gerichte gibt es. Allergien bitte in der Reservierung angeben.",
    fr:"Oui — options sans gluten et véganes. Indiquez vos allergies dans la réservation.",
    pt:"Sim — opções sem glúten e veganas. Informe alergias na reserva.",
    it:"Sì — opzioni senza glutine e vegane. Indica le allergie nella prenotazione.",
    pl:"Tak — dania bezglutenowe i wegańskie. Alergie wpisz w rezerwacji.",
    uk:"Так — є безглютенові та веганські страви. Зазначте алергії у бронюванні.",
    zh:"有的——提供无麸质和纯素菜品。预订时备注过敏信息，厨房会注意。",
    ja:"はい、グルテンフリーとヴィーガンメニューがあります。アレルギーは予約時にご記入ください。",
    ko:"네, 글루텐프리와 비건 메뉴가 있습니다. 알레르기는 예약 메모에 적어주세요."},
  kidsdogs:{en:"Kids are welcome — kids menu $9 with juice, high chairs available. Dogs are welcome on the patio; we bring a water bowl and a pup treat.",
    ru:"Дети — добро пожаловать: детское меню $9 с соком, есть стульчики. С собаками можно на патио: принесём миску воды и лакомство.",
    es:"Niños bienvenidos: menú infantil $9 con jugo y tronas. Perros en la terraza, con agua y premio.",
    de:"Kinder willkommen: Kindermenü $9 mit Saft, Hochstühle vorhanden. Hunde auf der Terrasse erlaubt, Wasser inklusive.",
    fr:"Enfants bienvenus : menu enfant 9 $ avec jus, chaises hautes. Chiens acceptés en terrasse, eau offerte.",
    pt:"Crianças bem-vindas: menu kids $9 com suco e cadeirões. Cães no pátio, com água e petisco.",
    it:"Bambini benvenuti: menu kids $9 con succo e seggioloni. Cani in patio, acqua e snack inclusi.",
    pl:"Dzieci mile widziane: menu dziecięce $9 z sokiem, krzesełka. Psy na patio, woda i smakołyk gratis.",
    uk:"Діти — ласкаво просимо: дитяче меню $9 із соком, є стільчики. Із собаками можна на патіо, вода й ласощі від нас.",
    zh:"欢迎小朋友：儿童餐 $9 含果汁，有儿童椅。狗狗可以在露台，我们会提供水和零食。",
    ja:"お子様歓迎：キッズメニュー$9（ジュース付き）、ベビーチェアあり。犬はテラスOK、水とおやつ付き。",
    ko:"어린이 환영: 키즈 메뉴 $9(주스 포함), 아기 의자 있습니다. 강아지는 파티오 가능, 물과 간식 제공."},
  music:{en:"Live music on the patio Fri–Sat 18:00–21:00 in season (May–September), weather permitting. No cover charge.",
    ru:"Живая музыка на патио пт–сб 18:00–21:00 в сезон (май–сентябрь), если погода позволяет. Вход бесплатный.",
    es:"Música en vivo en la terraza vie–sáb 18:00–21:00 en temporada (mayo–septiembre), sin cover.",
    de:"Live-Musik auf der Terrasse Fr–Sa 18–21 Uhr in der Saison (Mai–September), kein Eintritt.",
    fr:"Musique live en terrasse ven–sam 18 h–21 h en saison (mai–septembre), entrée libre.",
    pt:"Música ao vivo no pátio sex–sáb 18h–21h na temporada (maio–setembro), sem couvert.",
    it:"Musica dal vivo in patio ven–sab 18:00–21:00 in stagione (maggio–settembre), ingresso libero.",
    pl:"Muzyka na żywo na patio pt–sob 18:00–21:00 w sezonie (maj–wrzesień), wstęp wolny.",
    uk:"Жива музика на патіо пт–сб 18:00–21:00 у сезон (травень–вересень), вхід вільний.",
    zh:"旺季（5–9月）周五、周六18:00–21:00露台有现场音乐，免入场费（视天气）。",
    ja:"シーズン中（5〜9月）金・土18:00–21:00、テラスで生演奏。入場無料（天候次第）。",
    ko:"시즌(5~9월) 금·토 18:00–21:00 파티오 라이브 음악, 입장료 없음(날씨에 따라)."},
  groups:{en:"Private parties & groups: patio semi-private area for 20–40 guests, set menus from $28/person. Tell me date and headcount in the Reserve tab (choose 'group') or leave a lead and we'll call back.",
    ru:"Банкеты и группы: полуприватная зона патио на 20–40 гостей, сет-меню от $28/чел. Укажите дату и число гостей во вкладке Reserve (тип «группа») — перезвоним.",
    es:"Eventos y grupos: zona semiprivada para 20–40, menús desde $28/persona. Deja fecha y número en Reserve.",
    de:"Feiern & Gruppen: halbprivater Terrassenbereich für 20–40 Gäste, Menüs ab $28/Person. Datum und Personenzahl im Reserve-Tab angeben.",
    fr:"Événements et groupes : espace semi-privé 20–40 personnes, menus dès 28 $/pers. Indiquez date et nombre dans Reserve.",
    pt:"Eventos e grupos: área semiprivada para 20–40, menus a partir de $28/pessoa. Informe data e número em Reserve.",
    it:"Eventi e gruppi: area semi-privata per 20–40 ospiti, menu da $28/persona. Indica data e numero in Reserve.",
    pl:"Przyjęcia i grupy: półprywatna strefa patio dla 20–40 gości, menu od $28/os. Podaj datę i liczbę w Reserve.",
    uk:"Банкети й групи: напівприватна зона патіо на 20–40 гостей, сет-меню від $28/особа. Зазначте дату й кількість у Reserve.",
    zh:"私人聚会/团体：露台半包区可容20–40人，套餐$28/人起。在 Reserve 标签页留下日期和人数。",
    ja:"貸切・団体：テラス半個室20〜40名、コース$28/人〜。Reserveタブで日付と人数をお知らせください。",
    ko:"단체/행사: 파티오 세미 프라이빗 20~40명, 세트 메뉴 $28/인부터. Reserve 탭에 날짜와 인원을 남겨주세요."},
  giftcards:{en:"Gift cards: $25 / $50 / $100, buy at the host stand or ask us to email one — leave your email in chat and we'll send a payment link.",
    ru:"Подарочные карты: $25 / $50 / $100 — на стойке хоста или пришлём по email: оставьте адрес в чате, отправим ссылку на оплату.",
    es:"Tarjetas regalo: $25/$50/$100 en el local o por email — déjanos tu correo.",
    de:"Geschenkkarten: $25/$50/$100 vor Ort oder per E-Mail — einfach E-Mail im Chat lassen.",
    fr:"Cartes cadeaux : 25/50/100 $ sur place ou par e-mail — laissez votre adresse.",
    pt:"Cartões-presente: $25/$50/$100 no local ou por e-mail — deixe seu e-mail.",
    it:"Carte regalo: $25/$50/$100 in loco o via email — lascia la tua email.",
    pl:"Karty podarunkowe: $25/$50/$100 na miejscu lub e-mailem — zostaw adres.",
    uk:"Подарункові картки: $25/$50/$100 на місці або email — залиште адресу в чаті.",
    zh:"礼品卡：$25/$50/$100，可在店内购买或通过邮件发送——留下邮箱即可。",
    ja:"ギフトカード：$25/$50/$100。店頭またはメールで。メールアドレスをどうぞ。",
    ko:"기프트 카드: $25/$50/$100, 매장 또는 이메일로 구매 가능 — 이메일을 남겨주세요."},
  reservation:{en:"I can book a table right here — open the Reserve tab, pick date, time and party size. For tonight, patio tables usually free up after 20:30.",
    ru:"Могу забронировать столик прямо здесь — откройте вкладку Reserve, выберите дату, время и число гостей. На сегодня столики на патио обычно освобождаются после 20:30.",
    es:"Puedo reservar aquí mismo: abre la pestaña Reserve y elige fecha, hora y personas.",
    de:"Ich reserviere direkt hier: Reserve-Tab öffnen, Datum, Uhrzeit und Personenzahl wählen.",
    fr:"Je réserve ici même : onglet Reserve, choisissez date, heure et nombre de personnes.",
    pt:"Posso reservar aqui: aba Reserve, escolha data, hora e número de pessoas.",
    it:"Prenoto qui: scheda Reserve, scegli data, ora e numero di ospiti.",
    pl:"Zarezerwuję tutaj: zakładka Reserve, wybierz datę, godzinę i liczbę osób.",
    uk:"Можу забронювати тут: вкладка Reserve, оберіть дату, час і кількість гостей.",
    zh:"我可以直接帮您订位：打开 Reserve 标签页，选择日期、时间和人数。",
    ja:"こちらで予約できます。Reserveタブで日付・時間・人数を選んでください。",
    ko:"여기서 바로 예약할 수 있어요. Reserve 탭에서 날짜, 시간, 인원을 선택하세요."},
  waitlist:{en:"No table right now? Join the waitlist in the Waitlist tab — we'll text you when your table is ready, so you can stroll the Boardwalk instead of standing at the door.",
    ru:"Нет свободного столика? Встаньте в очередь во вкладке Waitlist — пришлём SMS, когда столик будет готов, а вы пока прогуляетесь по Boardwalk.",
    es:"¿Sin mesa ahora? Únete a la lista de espera y te avisamos por SMS cuando esté lista.",
    de:"Gerade kein Tisch frei? Warteliste im Waitlist-Tab — wir texten, sobald Ihr Tisch bereit ist.",
    fr:"Pas de table tout de suite ? Liste d'attente dans l'onglet Waitlist, on vous envoie un SMS quand c'est prêt.",
    pt:"Sem mesa agora? Entre na lista de espera e avisamos por SMS quando estiver pronta.",
    it:"Nessun tavolo ora? Lista d'attesa nella scheda Waitlist: ti scriviamo quando è pronto.",
    pl:"Brak wolnego stolika? Dołącz do listy oczekujących — wyślemy SMS, gdy stolik będzie gotowy.",
    uk:"Немає вільного столика? Станьте в чергу у Waitlist — надішлемо SMS, коли столик буде готовий.",
    zh:"现在没位？在 Waitlist 标签页排队，桌子准备好会短信通知您。",
    ja:"今満席でも、Waitlistタブで順番待ち登録を。席が空いたらSMSでお知らせします。",
    ko:"지금 자리가 없나요? Waitlist 탭에서 대기 등록하면 자리가 나면 문자로 알려드려요."},
  pickup:{en:"Pickup ordering is in the Pickup tab — ready in about 15–20 minutes. Ordering direct here means no delivery-app commissions, so prices stay lower.",
    ru:"Заказ навынос — во вкладке Pickup, готово за 15–20 минут. Прямой заказ без комиссий приложений доставки, поэтому цены ниже.",
    es:"Pedidos para recoger en la pestaña Pickup, listos en 15–20 min, sin comisiones de apps.",
    de:"Abholung im Pickup-Tab, fertig in 15–20 Minuten, ohne Liefer-App-Gebühren.",
    fr:"Commande à emporter dans l'onglet Pickup, prête en 15–20 min, sans frais d'apps.",
    pt:"Retirada na aba Pickup, pronto em 15–20 min, sem taxas de apps.",
    it:"Asporto nella scheda Pickup, pronto in 15–20 minuti, senza commissioni delle app.",
    pl:"Odbiór osobisty w zakładce Pickup, gotowe w 15–20 min, bez prowizji aplikacji.",
    uk:"Замовлення на винос — у вкладці Pickup, готово за 15–20 хвилин, без комісій застосунків.",
    zh:"自取下单在 Pickup 标签页，约15–20分钟备好，直接下单免平台费。",
    ja:"テイクアウトはPickupタブ、15〜20分で完成。直接注文で手数料なし。",
    ko:"픽업 주문은 Pickup 탭, 15~20분 소요. 직접 주문이라 앱 수수료가 없습니다."},
  location:{en:"We're at {address}, one block from the Boardwalk. Call us: {phone}.",
    ru:"Мы по адресу {address}, в одном квартале от Boardwalk. Телефон: {phone}.",
    es:"Estamos en {address}, a una cuadra del Boardwalk. Tel: {phone}.",
    de:"Wir sind in der {address}, einen Block vom Boardwalk. Tel: {phone}.",
    fr:"Nous sommes au {address}, à un pâté de maisons du Boardwalk. Tél : {phone}.",
    pt:"Estamos em {address}, a um quarteirão do Boardwalk. Tel: {phone}.",
    it:"Siamo in {address}, a un isolato dal Boardwalk. Tel: {phone}.",
    pl:"Jesteśmy przy {address}, przecznicę od Boardwalk. Tel: {phone}.",
    uk:"Ми за адресою {address}, за квартал від Boardwalk. Тел: {phone}.",
    zh:"我们位于{address}，距海滨步道一个街区。电话：{phone}。",
    ja:"住所は{address}、ボードウォークから1ブロック。電話：{phone}。",
    ko:"주소는 {address}, 보드워크에서 한 블록 거리입니다. 전화: {phone}."},
  fallback:{en:"Good question — I've noted it for our team. Meanwhile I can help with hours, menu, parking, reservations, waitlist and pickup orders. You can also call us: {phone}.",
    ru:"Хороший вопрос — передал команде. А пока могу помочь с часами работы, меню, парковкой, бронью, очередью и заказами навынос. Телефон: {phone}.",
    es:"Buena pregunta, la paso al equipo. Puedo ayudar con horarios, menú, estacionamiento, reservas y pedidos. Tel: {phone}.",
    de:"Gute Frage — ich gebe sie ans Team weiter. Ich helfe bei Zeiten, Menü, Parken, Reservierung und Abholung. Tel: {phone}.",
    fr:"Bonne question, je transmets à l'équipe. Je peux aider pour horaires, menu, parking, réservations et à emporter. Tél : {phone}.",
    pt:"Boa pergunta, passei para a equipe. Posso ajudar com horários, cardápio, estacionamento, reservas e retirada. Tel: {phone}.",
    it:"Bella domanda, la passo al team. Posso aiutare con orari, menu, parcheggio, prenotazioni e asporto. Tel: {phone}.",
    pl:"Dobre pytanie — przekazałem zespołowi. Pomogę w godzinach, menu, parkingu, rezerwacjach i odbiorze. Tel: {phone}.",
    uk:"Гарне запитання — передав команді. Можу допомогти з годинами, меню, паркуванням, бронюванням і виносом. Тел: {phone}.",
    zh:"好问题，已转交团队。我可以帮您查营业时间、菜单、停车、预订和自取。电话：{phone}。",
    ja:"良い質問ですね。チームに伝えます。営業時間・メニュー・駐車場・予約・テイクアウトはお任せください。電話：{phone}。",
    ko:"좋은 질문이에요. 팀에 전달했어요. 영업시간, 메뉴, 주차, 예약, 픽업은 도와드릴게요. 전화: {phone}."}
};
const KEYWORDS = {
  hours:["hour","open","close","when","час","открыт","закрыт","когда","hora","abierto","cierra","öffnungszeit","geöffnet","schließt","horaire","ouvert","ferme","horário","aberto","fecha","orari","aperto","chiude","godzin","otwarte","zamkn","годин","відкрит","зачинен","营业","开门","关门","営業","開店","閉店","영업","열어","닫"],
  menu:["menu","eat","food","dish","special","меню","поесть","блюд","фирмен","menú","comida","speisekarte","essen","carte","plat","cardápio","comida","menu","piatti","menu","dania","меню","їжа","страви","菜单","菜","メニュー","料理","메뉴","음식"],
  parking:["parking","park","car","парков","машин","estacionamiento","aparcamiento","parken","parkplatz","parking","estacionamento","parcheggio","parking","паркування","停车","駐車","주차"],
  dietary:["gluten","vegan","vegetarian","allerg","безглютен","веган","аллерг","sin gluten","vegano","glutenfrei","vegan","sans gluten","végan","sem glúten","vegano","senza glutine","vegano","bezgluten","wegań","безглютен","веган","алерг","无麸质","纯素","过敏","グルテン","ヴィーガン","アレルギー","글루텐","비건","알레르기"],
  kidsdogs:["kid","child","dog","pet","дет","ребён","собак","niño","perro","kinder","hund","enfant","chien","criança","cachorro","bambini","cane","dzieci","pies","діт","собак","儿童","孩子","狗","子供","犬","아이","강아지","개"],
  music:["music","live","band","музык","концерт","música","musik","musique","música","musica","muzyka","музика","音乐","音楽","음악"],
  groups:["group","party","private","event","birthday","банкет","групп","вечерин","день рождения","grupo","fiesta","evento","gruppe","feier","groupe","événement","grupo","festa","gruppo","evento","grupa","przyjęcie","група","банкет","团体","聚会","包场","団体","貸切","파티","단체","행사"],
  giftcards:["gift card","gift","подарочн","сертификат","tarjeta regalo","geschenkkarte","carte cadeau","cartão-presente","carta regalo","karta podarunkowa","подарунков","礼品卡","ギフトカード","기프트"],
  reservation:["reserv","book a table","table for","брон","столик","забронир","reserva","mesa","reservier","tisch","réserv","table","reserva","mesa","prenot","tavolo","rezerwac","stolik","бронюван","столик","预订","订位","予約","席","예약","테이블"],
  waitlist:["wait","queue","line","очеред","ждать","lista de espera","espera","warteliste","warten","attente","fila","lista de espera","attesa","lista oczekujących","черга","排队","等位","順番待ち","대기","웨이팅"],
  pickup:["pickup","pick up","takeout","take away","to go","навынос","забрать","самовивоз","para recoger","llevar","abholung","mitnehmen","à emporter","retirada","asporto","na wynos","на винос","自取","外带","テイクアウト","持ち帰り","픽업","포장"],
  location:["where","address","located","direction","адрес","где вы","как дойти","dónde","dirección","wo","adresse","où","adresse","onde","endereço","dove","indirizzo","gdzie","adres","де ви","адреса","地址","在哪","住所","どこ","주소","어디"]
};

// ---------- storage ----------
let pool = null;
const mem = { users:[], sessions:[], conversations:[], messages:[], reservations:[], waitlist:[], orders:[], leads:[], settings:[], knowledge:[], activity:[], notifications:[] };
const TABLES = Object.keys(mem);
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
function hashPw(pw){ const salt=crypto.randomBytes(16).toString("hex"); const h=crypto.scryptSync(pw,salt,64).toString("hex"); return salt+":"+h; }
function verifyPw(pw,stored){ try{ const [salt,h]=stored.split(":"); return crypto.timingSafeEqual(Buffer.from(h,"hex"), crypto.scryptSync(pw,salt,64)); }catch{ return false; } }

async function initDb(){
  if(!DATABASE_URL){ console.log("No DATABASE_URL — in-memory store (demo mode)."); await seed(); return; }
  console.log("AI Cafe Host starting: connecting to PostgreSQL (Supabase)...");
  const { Pool } = require("pg");
  pool = new Pool({ connectionString: DATABASE_URL,
    ssl: /supabase|sslmode=require/.test(DATABASE_URL) ? { rejectUnauthorized:false } : undefined,
    max:10, connectionTimeoutMillis:15000, query_timeout:20000 });
  pool.on("error", e=>console.error("PostgreSQL pool error:", e.message));
  if (DB_SCHEMA) pool.on("connect", client => {
    client.query(`SET search_path TO "${DB_SCHEMA}", public`).catch(e=>console.error("SET search_path failed:", e.message));
  });
  await ensureSchema(pool);
  for(const t of TABLES){
    await pool.query(`CREATE TABLE IF NOT EXISTS ${qname(t)} (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT now())`);
    await pool.query(`ALTER TABLE ${qname(t)} ENABLE ROW LEVEL SECURITY`);
  }
  console.log("Database connected, schema ready.");
  await seed();
}
async function all(t){
  if(!pool) return [...mem[t]];
  const r = await pool.query(`SELECT data FROM ${qname(t)} ORDER BY created_at ASC`);
  return r.rows.map(x=>x.data);
}
async function put(t,obj){
  if(!pool){ const i=mem[t].findIndex(x=>x.id===obj.id); if(i>=0) mem[t][i]=obj; else mem[t].push(obj); return obj; }
  await pool.query(`INSERT INTO ${qname(t)}(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data`,[obj.id,JSON.stringify(obj)]);
  return obj;
}
async function seed(){
  const users = await all("users");
  if(!users.find(u=>u.username==="admin"))
    await put("users",{id:id(),username:"admin",password_hash:hashPw(ADMIN_PASSWORD),role:"admin",created_at:now()});
  const settings = await all("settings");
  if(!settings.length) await put("settings",{id:"main",...DEFAULT_SETTINGS});
  const knowledge = await all("knowledge");
  if(!knowledge.length) await put("knowledge",{id:"main",answers:A,keywords:KEYWORDS});
}
async function getSettings(){ const s=await all("settings"); return s[0]||{id:"main",...DEFAULT_SETTINGS}; }
async function getKnowledge(){ const k=await all("knowledge"); return k[0]||{id:"main",answers:A,keywords:KEYWORDS}; }
async function logActivity(type,text){ await put("activity",{id:id(),type,text,created_at:now()}); }
// ---------- owner email notifications (Resend; webhook optional) ----------
// Config: admin settings (DB) with env fallbacks. Never crashes the app;
// every attempt is written to the notifications log. Mirrors AI Front Desk.
const SECRET_SETTINGS = ["resend_api_key"];
function maskedSettings(s){ const m={...s}; for(const k of SECRET_SETTINGS) if(m[k]) m[k]="••••••••"; return m; }
async function notifyConfig(){
  const s=await getSettings();
  return { webhook:s.notify_webhook_url||process.env.NOTIFY_WEBHOOK_URL||"",
    email:s.notify_email||process.env.NOTIFY_EMAIL||"",
    resendKey:s.resend_api_key||process.env.RESEND_API_KEY||"", biz:s.name };
}
async function fetchTimeout(url,opts,ms=6000){
  const ctl=new AbortController(); const t=setTimeout(()=>ctl.abort(),ms);
  try{ return await fetch(url,{...opts,signal:ctl.signal}); } finally{ clearTimeout(t); }
}
async function notify(type,title,body){
  const cfg=await notifyConfig().catch(()=>({}));
  const channels=[];
  if(cfg.webhook) channels.push(["webhook",async()=>{
    const r=await fetchTimeout(cfg.webhook,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({type,title,body,business:cfg.biz,ts:now()})});
    if(!r.ok) throw new Error("HTTP "+r.status); }]);
  if(cfg.email&&cfg.resendKey) channels.push(["email",async()=>{
    const r=await fetchTimeout("https://api.resend.com/emails",
      {method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${cfg.resendKey}`},
       body:JSON.stringify({from:"AI Host <onboarding@resend.dev>",to:[cfg.email],
         subject:`[${cfg.biz}] ${title}`,text:body})});
    if(!r.ok) throw new Error("HTTP "+r.status); }]);
  const log=(channel,status,detail)=>put("notifications",{id:id(),type,title,body,channel,status,detail,created_at:now()}).catch(()=>{});
  if(!channels.length){
    await log("none","not_configured",cfg.email&&!cfg.resendKey
      ?"Email set but no Resend API key":"No channel configured (email/webhook) — event is in the dashboard");
    return {configured:false};
  }
  const results=[];
  for(const [channel,fn] of channels){
    try{ await fn(); await log(channel,"sent",""); results.push({channel,status:"sent"}); }
    catch(e){ await log(channel,"failed",String(e.message||e).slice(0,200)); results.push({channel,status:"failed"}); }
  }
  return {configured:true,results};
}
const notifyAsync=(type,title,body)=>{ notify(type,title,body).catch(e=>console.error("notify:",e.message)); };
async function notifyStatus(){
  const cfg=await notifyConfig().catch(()=>({}));
  return {email:!!(cfg.email&&cfg.resendKey),email_set:!!cfg.email,webhook:!!cfg.webhook,
    configured:!!(cfg.webhook||(cfg.email&&cfg.resendKey))};
}


// ---------- chat brain ----------
function detectIntent(msg,keywords){
  const m = " "+msg.toLowerCase()+" ";
  let best=null,bestScore=0;
  for(const [key,words] of Object.entries(keywords)){
    let score=0; for(const w of words) if(m.includes(w.toLowerCase())) score+=w.length;
    if(score>bestScore){bestScore=score;best=key;}
  }
  return bestScore>0?best:"fallback";
}
function fill(tpl,s){ return tpl.replaceAll("{name}",s.name).replaceAll("{hours}",s.hours).replaceAll("{phone}",s.phone).replaceAll("{address}",s.address); }

// ---------- http helpers ----------
function send(res,code,obj,headers={}){
  const body = typeof obj==="string"?obj:JSON.stringify(obj);
  res.writeHead(code,{"Content-Type":typeof obj==="string"?"text/html; charset=utf-8":"application/json",...headers});
  res.end(body);
}
function readBody(req){ return new Promise(r=>{ let d=""; req.on("data",c=>d+=c); req.on("end",()=>{ try{r(JSON.parse(d||"{}"));}catch{r({});} }); }); }
function cookies(req){ const o={}; (req.headers.cookie||"").split(";").forEach(p=>{const [k,...v]=p.trim().split("="); if(k)o[k]=decodeURIComponent(v.join("="));}); return o; }
async function sessionUser(req){
  const sid = cookies(req).sid; if(!sid) return null;
  const sessions = await all("sessions"); const s = sessions.find(x=>x.id===sid);
  if(!s || new Date(s.expires_at)<new Date()) return null;
  const users = await all("users"); return users.find(u=>u.id===s.user_id)||null;
}

const server = http.createServer(async (req,res)=>{
  try{
    const url = new URL(req.url,"http://x"); const p=url.pathname;
    if(p==="/api/health") return send(res,200,{ok:true,db:pool?"postgresql":"memory"});
    if(p==="/api/config"&&req.method==="GET"){
      const s=await getSettings();
      return send(res,200,{name:s.name,tagline:s.tagline,hours:s.hours,address:s.address,phone:s.phone,menu:s.menu,langs:LANGS});
    }
    if(p==="/api/chat"&&req.method==="POST"){
      const b=await readBody(req); const lang=LANGS.includes(b.lang)?b.lang:"en";
      const s=await getSettings(); const k=await getKnowledge();
      let conv=null; const convs=await all("conversations");
      if(b.conversationId) conv=convs.find(c=>c.id===b.conversationId);
      if(!conv){ conv={id:id(),lang,channel:b.channel||"chat",created_at:now(),after_hours:new Date().getHours()>=21||new Date().getHours()<8}; await put("conversations",conv); await logActivity("chat",`New ${conv.channel} conversation (${lang})`); }
      const intent = b.intent && k.answers[b.intent] ? b.intent : detectIntent(String(b.message||""),k.keywords);
      const tpl = (k.answers[intent]&&(k.answers[intent][lang]||k.answers[intent].en))||k.answers.fallback.en;
      const reply = fill(tpl,s);
      await put("messages",{id:id(),conversation_id:conv.id,role:"guest",text:String(b.message||""),lang,created_at:now()});
      await put("messages",{id:id(),conversation_id:conv.id,role:"ai",text:reply,lang,intent,created_at:now()});
      if(intent==="fallback"&&String(b.message||"").trim())
        notifyAsync("unanswered_question","❓ Guest question needs a human",`"${String(b.message).slice(0,300)}" (${lang}) — reply from the AI Host dashboard.`);
      return send(res,200,{conversationId:conv.id,intent,reply});
    }
    if(p==="/api/reservations"&&req.method==="POST"){
      const b=await readBody(req);
      if(!b.name||!b.phone||!b.date||!b.time) return send(res,400,{error:"name, phone, date, time required"});
      const r={id:id(),kind:b.kind||"table",name:b.name,phone:b.phone,date:b.date,time:b.time,party_size:Number(b.party_size)||2,notes:b.notes||"",status:"confirmed",created_at:now()};
      await put("reservations",r); await logActivity("reservation",`Reservation ${r.date} ${r.time}, party of ${r.party_size} (${r.name})`);
      notifyAsync("new_reservation",r.kind==="group"?"🎉 New group/party reservation":"📅 New table reservation",
        `${r.name} · ${r.phone}\n${r.date} ${r.time} · party of ${r.party_size}${r.notes?"\n"+r.notes:""}`);
      return send(res,201,{ok:true,reservation:r,confirmation:`Table for ${r.party_size} on ${r.date} at ${r.time} confirmed for ${r.name}. SMS confirmation sent to ${r.phone} (simulation).`});
    }
    if(p==="/api/waitlist"&&req.method==="POST"){
      const b=await readBody(req);
      if(!b.name||!b.phone) return send(res,400,{error:"name, phone required"});
      const wl=await all("waitlist"); const waiting=wl.filter(x=>x.status==="waiting").length;
      const w={id:id(),name:b.name,phone:b.phone,party_size:Number(b.party_size)||2,position:waiting+1,eta_min:(waiting+1)*10,status:"waiting",created_at:now()};
      await put("waitlist",w); await logActivity("waitlist",`Waitlist join: ${w.name}, party of ${w.party_size}, position ${w.position}`);
      notifyAsync("waitlist_join","⏳ New waitlist guest",`${w.name} · ${w.phone} · party of ${w.party_size} · position ${w.position} (~${w.eta_min} min)`);
      return send(res,201,{ok:true,waitlist:w,message:`You're #${w.position} in line (~${w.eta_min} min). We'll text ${w.phone} when your table is ready (simulation).`});
    }
    if(p==="/api/orders"&&req.method==="POST"){
      const b=await readBody(req); const s=await getSettings();
      if(!Array.isArray(b.items)||!b.items.length) return send(res,400,{error:"items required"});
      const items=b.items.map(it=>{ const m=s.menu.find(x=>x.id===it.id); return m?{id:m.id,name:m.name,price:m.price,qty:Math.max(1,Number(it.qty)||1)}:null; }).filter(Boolean);
      if(!items.length) return send(res,400,{error:"no valid items"});
      const total=items.reduce((a,i)=>a+i.price*i.qty,0);
      const o={id:id(),name:b.name||"Guest",phone:b.phone||"",items,total:Math.round(total*100)/100,
        commission_saved:Math.round(total*(s.deliveryCommissionPct||25))/100,
        pickup_in_min:20,status:"received",created_at:now()};
      await put("orders",o); await logActivity("order",`Pickup order $${o.total} (${o.name})`);
      notifyAsync("pickup_order","🥡 New pickup order",
        `${o.name}${o.phone?" · "+o.phone:""}\n${items.map(i=>i.name+" ×"+i.qty).join(", ")}\nTotal $${o.total.toFixed(2)} · ready in ~20 min`);
      return send(res,201,{ok:true,order:o,message:`Order received! Ready for pickup in ~20 minutes. Total $${o.total.toFixed(2)} — direct order, no delivery-app fees.`});
    }
    if(p==="/api/leads"&&req.method==="POST"){
      const b=await readBody(req);
      const l={id:id(),kind:b.kind||"missed_call",name:b.name||"",phone:b.phone||"",details:b.details||"",status:"new",created_at:now()};
      await put("leads",l); await logActivity("lead",`${l.kind} lead ${l.phone}`);
      notifyAsync("lead","📞 New lead ("+l.kind+")",`${l.name?l.name+" · ":""}${l.phone}\n${l.details}`);
      return send(res,201,{ok:true,lead:l});
    }
    if(p==="/api/login"&&req.method==="POST"){
      const b=await readBody(req); const users=await all("users");
      const u=users.find(x=>x.username===String(b.username||"").toLowerCase());
      if(!u||!verifyPw(String(b.password||""),u.password_hash)) return send(res,401,{error:"Invalid login or password"});
      const sid=id(); const exp=new Date(Date.now()+14*864e5).toISOString();
      await put("sessions",{id:sid,user_id:u.id,expires_at:exp,created_at:now()});
      return send(res,200,{ok:true,username:u.username},{"Set-Cookie":`sid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${14*86400}${COOKIE_SECURE?"; Secure":""}`});
    }
    if(p==="/api/logout"&&req.method==="POST")
      return send(res,200,{ok:true},{"Set-Cookie":"sid=; HttpOnly; Path=/; Max-Age=0"});
    if(p.startsWith("/api/admin/")){
      const user=await sessionUser(req); if(!user) return send(res,401,{error:"login required"});
      if(p==="/api/admin/summary"&&req.method==="GET"){
        const [convs,resv,wl,orders,leads,acts,notifs]=await Promise.all([all("conversations"),all("reservations"),all("waitlist"),all("orders"),all("leads"),all("activity"),all("notifications")]);
        const s=await getSettings();
        const orderTotal=orders.reduce((a,o)=>a+(o.total||0),0);
        return send(res,200,{settings:maskedSettings(s),notify_status:await notifyStatus(),notifications:notifs.slice(-50).reverse(),
          kpi:{chats:convs.length,after_hours:convs.filter(c=>c.after_hours).length,
            reservations:resv.length,waitlist:wl.filter(w=>w.status==="waiting").length,
            orders:orders.length,order_total:Math.round(orderTotal*100)/100,
            commission_saved:Math.round(orders.reduce((a,o)=>a+(o.commission_saved||0),0)*100)/100,leads:leads.length},
          reservations:resv.slice(-50).reverse(),waitlist:wl.slice(-50).reverse(),
          orders:orders.slice(-50).reverse(),leads:leads.slice(-50).reverse(),
          activity:acts.slice(-30).reverse()});
      }
      const m=p.match(/^\/api\/admin\/(reservations|waitlist|orders|leads)\/([\w-]+)$/);
      if(m&&req.method==="PATCH"){
        const b=await readBody(req); const rows=await all(m[1]); const row=rows.find(x=>x.id===m[2]);
        if(!row) return send(res,404,{error:"not found"});
        row.status=b.status||row.status; await put(m[1],row); return send(res,200,{ok:true,row});
      }
      if(p==="/api/admin/notify-test"&&req.method==="POST"){
        const r=await notify("test","🔔 Test notification","AI Host notifications are working. Reservations, waitlist, pickup orders and guest questions will arrive here instantly.");
        return send(res,200,{ok:true,...r});
      }
      if(p==="/api/admin/settings"&&req.method==="PUT"){
        const b=await readBody(req); const s=await getSettings();
        for(const k of SECRET_SETTINGS) if(b[k]!==undefined&&String(b[k]).startsWith("••")) delete b[k];
        const next={...s,...b,id:"main"}; await put("settings",next); return send(res,200,{ok:true,settings:maskedSettings(next)});
      }
      if(p==="/api/admin/knowledge"&&req.method==="GET") return send(res,200,await getKnowledge());
      if(p==="/api/admin/knowledge"&&req.method==="PUT"){
        const b=await readBody(req); const k=await getKnowledge();
        if(b.answers) k.answers=b.answers; if(b.keywords) k.keywords=b.keywords;
        await put("knowledge",k); return send(res,200,{ok:true});
      }
      return send(res,404,{error:"not found"});
    }
    if(p==="/widget.js"){
      const host=req.headers.host;
      return send(res,200,`(function(){var b=document.createElement('button');b.textContent='💬 Chat with us';b.style.cssText='position:fixed;right:18px;bottom:18px;z-index:9999;background:#0b3b4f;color:#fff;border:0;border-radius:999px;padding:13px 20px;font:600 15px system-ui;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.25)';b.onclick=function(){window.open('https://${host}/','ai-host','width=420,height=720')};document.body.appendChild(b);})();`,
        {"Content-Type":"application/javascript"});
    }
    // static
    const file = p==="/" ? "index.html" : p.slice(1);
    const candidates=[path.join(__dirname,"public",file),path.join(__dirname,file)];
    for(const f of candidates){
      if(f.startsWith(__dirname)&&fs.existsSync(f)&&fs.statSync(f).isFile()){
        const type=f.endsWith(".html")?"text/html; charset=utf-8":f.endsWith(".js")?"application/javascript":"text/plain";
        return send(res,200,fs.readFileSync(f,"utf8"),{"Content-Type":type});
      }
    }
    return send(res,404,{error:"not found"});
  }catch(e){ console.error(e); return send(res,500,{error:"server error"}); }
});

initDb().then(()=>{
  server.listen(PORT,"0.0.0.0",()=>{
    console.log(`AI Cafe Host server: http://0.0.0.0:${PORT}`);
    console.log(pool?"Database: Supabase PostgreSQL via DATABASE_URL":"Database: in-memory demo mode");
  });
}).catch(e=>{
  console.error("Failed to connect to PostgreSQL / initialize schema:",e.message);
  console.error("Check DATABASE_URL (Supabase Session pooler URI) and that the project is not paused.");
  process.exit(1);
});
