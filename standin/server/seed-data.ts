/**
 * Sample data for the local stand-in org. Everything here is fictional: the company
 * (サンプル家電株式会社), its customers, agents, products and orders.
 */

export const CATEGORIES = ["Product_Defect", "Order_Delivery", "Billing", "How_To", "Repair_Warranty", "Membership"] as const;
export type Category = (typeof CATEGORIES)[number];

/** Small deterministic PRNG so the seed is the same on every run. */
export function rng(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  };
}

export const PRODUCTS = [
  "ロボット掃除機 RV-20", "電気ケトル KT-5", "空気清浄機 AP-300", "ドラム式洗濯機 WD-90", "冷蔵庫 FR-450",
  "ワイヤレスイヤホン EB-2", "電子レンジ MW-26", "炊飯器 RC-10", "4K テレビ TV-55", "電動歯ブラシ TB-1",
];

const SYMPTOMS = [
  "電源が入らない", "途中で止まってしまう", "異音がする", "充電できない", "ボタンが反応しない",
  "勝手に再起動する", "画面が映らない", "焦げたようなにおいがする", "水漏れしている", "エラーが消えない",
];

type Tpl = { subject: string[]; body: string[] };

const T: Record<Category, Tpl> = {
  Product_Defect: {
    subject: ["{p}の電源が入らない", "{p}から異音がします", "{p}にエラー {code} が表示される", "{p}が途中で止まる", "{p}が{s}", "{p}の不具合について", "{p}が動かなくなりました"],
    body: [
      "昨日から{s}。コンセントを差し直しても変わりません。",
      "購入して{n}か月ですが、最近{s}ようになりました。",
      "取扱説明書のとおりリセットしましたが、エラー {code} が表示されたままです。",
      "毎日使っていますが、今朝から{s}。どうすればよいでしょうか。",
      "本体のランプが点滅して動作しません。{s}状態です。",
    ],
  },
  Order_Delivery: {
    subject: ["注文した{p}が届かない", "配送日を変更したい", "注文をキャンセルしたい", "届いた商品が注文と違います", "配送状況を教えてください", "{p}の注文について", "お届け先を変更したい"],
    body: [
      "注文番号 {o} の{p}が、予定日を過ぎてもまだ届いていません。",
      "注文番号 {o} について、配送日を来週に変更できますか。",
      "{o} で注文した商品をキャンセルしたいです。まだ発送前だと思います。",
      "注文番号 {o} で{p}を頼みましたが、別の型番が届きました。",
      "配送業者の追跡番号が表示されません。注文番号は {o} です。",
    ],
  },
  Billing: {
    subject: ["請求金額が二重になっています", "返金はいつになりますか", "領収書を発行してほしい", "クレジットカードの請求について", "支払い方法を変更したい", "クーポンが適用されていない", "請求額が違います"],
    body: [
      "注文番号 {o} の代金がカードに2回請求されています。確認をお願いします。",
      "キャンセルした注文 {o} の返金がまだ口座に入っていません。",
      "会社の経費精算に使うので、注文 {o} の領収書を宛名入りで発行してください。",
      "明細の金額が注文時の金額と違います。注文番号は {o} です。",
      "注文 {o} の支払いを銀行振込からカードに変えたいです。",
    ],
  },
  How_To: {
    subject: ["{p}の使い方を教えてください", "{p}の設定方法がわからない", "Wi-Fi に接続するやり方", "タイマーの設定方法", "お手入れの方法を知りたい", "{p}をアプリと接続したい", "{p}の便利な使い方"],
    body: [
      "{p}を買いました。タイマー予約の設定方法を教えてください。",
      "{p}をスマートフォンのアプリにつなぐやり方がわかりません。",
      "フィルターのお手入れはどのくらいの頻度で、どうやればよいですか。",
      "説明書をなくしてしまいました。{p}の基本的な使い方を知りたいです。",
      "{p}の音量や表示の設定はどこで変えられますか。",
    ],
  },
  Repair_Warranty: {
    subject: ["{p}の修理を依頼したい", "保証期間を確認したい", "修理の費用はいくらですか", "修理に出した{p}はいつ戻りますか", "延長保証に加入したい", "部品を交換したい", "{p}の修理について"],
    body: [
      "{p}が故障したので修理をお願いしたいです。保証期間内だと思います。",
      "購入から{n}か月の{p}です。保証で無償修理になりますか。",
      "修理受付番号 R-{r} で預けた{p}の返却予定を教えてください。",
      "保証書をなくしたのですが、購入履歴で保証を受けられますか。",
      "{p}のフィルターを交換したいので、部品を注文できますか。",
    ],
  },
  Membership: {
    subject: ["パスワードを忘れました", "ログインできません", "退会したい", "ポイントが付与されていない", "登録メールアドレスを変更したい", "会員情報を変更したい", "会員登録について"],
    body: [
      "マイページにログインしようとするとパスワードが違うと表示されます。",
      "パスワード再設定のメールが届きません。迷惑メールにもありません。",
      "会員を退会したいのですが、手続きの方法を教えてください。",
      "注文 {o} のポイントがまだ付与されていません。",
      "引っ越したので、登録している住所と電話番号を変更したいです。",
    ],
  },
};

const OPENERS = ["", "", "お世話になっております。", "はじめて問い合わせます。", "すみません、", "こんにちは。"];
const CLOSERS = ["", "", "よろしくお願いします。", "ご確認をお願いします。", "至急ではありませんが、回答をお願いします。", "困っています。"];

export interface SampleInquiry {
  category: Category;
  subject: string;
  description: string;
  product: string;
}

export function makeInquiry(r: ReturnType<typeof rng>, category: Category): SampleInquiry {
  const p = r.pick(PRODUCTS);
  const fill = (s: string) =>
    s
      .replaceAll("{p}", p)
      .replaceAll("{s}", r.pick(SYMPTOMS))
      .replaceAll("{n}", String(r.int(2, 30)))
      .replaceAll("{code}", `E-${r.int(10, 59)}`)
      .replaceAll("{o}", `A-${r.int(10000, 99999)}`)
      .replaceAll("{r}", String(r.int(1000, 9999)));
  const t = T[category];
  // Real inquiries mix topics: a quarter of them carry a sentence from another category.
  const other = T[r.pick(CATEGORIES.filter((c) => c !== category))];
  const body = [
    r.pick(OPENERS),
    fill(r.pick(t.body)),
    r.chance(0.35) ? fill(r.pick(t.body)) : "",
    r.chance(0.25) ? fill(r.pick(other.body)) : "",
    r.pick(CLOSERS),
  ].filter(Boolean).join("");
  return { category, subject: fill(r.pick(t.subject)), description: body, product: p };
}

export const COMPANIES = ["株式会社みなと商事", "ひかり工務店", "さくら食品株式会社", "株式会社青葉システム", "やまびこ運送", "株式会社つばさ企画"];

export const CUSTOMER_NAMES = [
  "鈴木 花子", "田中 一郎", "高橋 美穂", "伊藤 誠", "渡辺 恵", "中村 優", "小林 直樹", "斎藤 由紀", "山口 亮", "森 千尋",
  "池田 智子", "橋本 健太", "阿部 真央", "石川 翼", "前田 彩", "藤田 浩", "岡田 葵", "後藤 隆", "長谷川 舞", "村上 陽介",
  "近藤 結衣", "坂本 悠", "遠藤 光", "青木 楓", "藤井 剛", "西村 遥", "福田 蓮", "太田 綾", "三浦 大和", "岡本 凛",
];

export interface AgentSeed {
  key: string;
  name: string;
  email: string;
  title: string;
  supervisor?: boolean;
  skills: Record<string, number>;
  capacity: number;
  presence: "Available" | "Busy" | "Offline";
}

export const AGENTS: AgentSeed[] = [
  { key: "sato", name: "佐藤 健", email: "sato@madoguchi.example", title: "サポート担当", skills: { Product_Support: 4, Usage_Guidance: 4, Repairs: 3 }, capacity: 6, presence: "Offline" },
  { key: "yamamoto", name: "山本 真理子", email: "yamamoto@madoguchi.example", title: "サポート担当", skills: { Product_Support: 5, Repairs: 3 }, capacity: 6, presence: "Busy" },
  { key: "inoue", name: "井上 美咲", email: "inoue@madoguchi.example", title: "サポート担当", skills: { Orders: 5, Billing: 3 }, capacity: 6, presence: "Offline" },
  { key: "kato", name: "加藤 大輔", email: "kato@madoguchi.example", title: "サポート担当", skills: { Billing: 5, Membership: 3, Orders: 2 }, capacity: 6, presence: "Available" },
  { key: "matsumoto", name: "松本 さくら", email: "matsumoto@madoguchi.example", title: "サポート担当", skills: { Usage_Guidance: 5, Membership: 4 }, capacity: 6, presence: "Available" },
  { key: "kimura", name: "木村 拓也", email: "kimura@madoguchi.example", title: "修理受付", skills: { Repairs: 5, Product_Support: 3 }, capacity: 6, presence: "Available" },
  { key: "shimizu", name: "清水 翔", email: "shimizu@madoguchi.example", title: "サポート担当", skills: { Orders: 4, Usage_Guidance: 3, Complaint_Handling: 3 }, capacity: 6, presence: "Available" },
  { key: "hayashi", name: "林 由美", email: "hayashi@madoguchi.example", title: "お客様相談室 責任者", supervisor: true, skills: { Complaint_Handling: 5, Product_Support: 3, Orders: 3, Billing: 3, Membership: 3 }, capacity: 8, presence: "Available" },
];

export interface ArticleSeed {
  urlName: string;
  title: string;
  summary: string;
  category: Category;
  answer: string;
}

export const ARTICLES: ArticleSeed[] = [
  { urlName: "rv-power-e12", title: "ロボット掃除機 RV シリーズ：電源が入らない・E-12 が表示されるとき", summary: "充電台の端子の汚れとバッテリーの接触を確認し、本体をリセットする手順", category: "Product_Defect",
    answer: "1. 充電台と本体の金属端子を乾いた布で拭いてください。\n2. 本体裏のバッテリーカバーを開け、バッテリーを差し直してください。\n3. 電源ボタンを10秒長押しして本体をリセットしてください。\n4. 充電台に戻して3時間充電してください。\nそれでも E-12 が消えない場合は、修理を承ります。" },
  { urlName: "kettle-no-heat", title: "電気ケトル KT-5：お湯が沸かない", summary: "空焚き防止機能が働いたときの戻し方", category: "Product_Defect",
    answer: "空焚き防止機能が働くと電源が入らなくなります。本体を冷ましてから水を入れ、電源プレートに置き直してください。" },
  { urlName: "washer-error-codes", title: "ドラム式洗濯機 WD-90：エラー表示の一覧", summary: "E-21（給水）、E-35（排水）、E-48（ドアロック）の意味と対処", category: "Product_Defect",
    answer: "E-21: 給水ホースの蛇口が開いているか確認してください。\nE-35: 排水フィルターの糸くずを取り除いてください。\nE-48: ドアを閉め直し、電源を入れ直してください。" },
  { urlName: "tv-no-picture", title: "4K テレビ TV-55：画面が映らない", summary: "入力切替と HDMI ケーブル、電源リセットの確認", category: "Product_Defect",
    answer: "リモコンの「入力切替」で正しい入力を選び、HDMI ケーブルを差し直してください。電源プラグを抜いて1分待ってから差し直すと改善することがあります。" },
  { urlName: "earbuds-charge", title: "ワイヤレスイヤホン EB-2：充電できない", summary: "ケースの端子とファームウェアの更新", category: "Product_Defect",
    answer: "ケースの充電端子を綿棒で掃除し、付属のケーブルで2時間充電してください。アプリからファームウェアを最新にしてください。" },
  { urlName: "delivery-status", title: "ご注文商品の配送状況を確認する", summary: "マイページの注文履歴から追跡番号を確認できます", category: "Order_Delivery",
    answer: "マイページ › 注文履歴 で該当の注文を開くと、配送業者と追跡番号が表示されます。発送から3日を過ぎても届かない場合はご連絡ください。" },
  { urlName: "change-delivery-date", title: "お届け日・お届け先を変更する", summary: "発送前なら注文履歴から変更できます", category: "Order_Delivery",
    answer: "発送前のご注文は、マイページ › 注文履歴 › お届け情報の変更 から変更できます。発送後は配送業者の再配達サービスをご利用ください。" },
  { urlName: "cancel-order", title: "注文をキャンセルする", summary: "発送前のキャンセル方法と返金の時期", category: "Order_Delivery",
    answer: "発送前であれば、注文履歴の「キャンセル」から手続きできます。返金はカード会社により1〜2回先の請求で相殺されます。" },
  { urlName: "wrong-item", title: "注文と違う商品が届いたとき", summary: "返送用の伝票をお送りし、正しい商品を手配します", category: "Order_Delivery",
    answer: "大変申し訳ございません。商品は開封せずに保管してください。返送用の着払い伝票をお送りし、正しい商品を優先して手配いたします。" },
  { urlName: "double-charge", title: "カードに二重に請求されているとき", summary: "仮売上（与信）と実際の請求の違い", category: "Billing",
    answer: "ご注文時に行う与信確認（仮売上）が明細に表示されることがあります。仮売上は数日で取り消されます。確定した請求が2件ある場合は返金いたします。" },
  { urlName: "refund-timing", title: "返金の時期について", summary: "お支払い方法ごとの返金までの日数", category: "Billing",
    answer: "クレジットカード: カード会社の締め日により1〜2か月。銀行振込: 手続きから5営業日以内にご指定の口座へ振り込みます。" },
  { urlName: "receipt", title: "領収書を発行する", summary: "マイページから宛名入りの領収書を PDF で発行できます", category: "Billing",
    answer: "マイページ › 注文履歴 › 領収書 から、宛名と但し書きを入力して PDF を発行できます。" },
  { urlName: "coupon", title: "クーポンが適用されないとき", summary: "対象商品・期限・併用の条件", category: "Billing",
    answer: "クーポンには対象商品と有効期限があります。他のクーポンとは併用できません。条件を満たしているのに適用されない場合はご連絡ください。" },
  { urlName: "wifi-setup", title: "家電を Wi-Fi に接続する（アプリ連携）", summary: "2.4GHz 帯の Wi-Fi を選び、アプリの手順に沿って接続", category: "How_To",
    answer: "1. スマートフォンを 2.4GHz 帯の Wi-Fi に接続します。\n2. アプリで「機器を追加」を選びます。\n3. 本体の Wi-Fi ボタンを3秒押し、画面の指示に従ってください。" },
  { urlName: "timer", title: "タイマー予約を設定する", summary: "炊飯器・洗濯機・ロボット掃除機の予約の方法", category: "How_To",
    answer: "本体の「予約」ボタンを押し、時刻を合わせて「スタート」を押します。アプリからも設定できます。" },
  { urlName: "filter-care", title: "フィルターのお手入れ", summary: "空気清浄機・ロボット掃除機のフィルターの掃除と交換の目安", category: "How_To",
    answer: "2週間に1回、掃除機でほこりを吸い取ってください。水洗いできるのはプレフィルターだけです。集じんフィルターは約2年で交換してください。" },
  { urlName: "repair-request", title: "修理を申し込む", summary: "修理受付の流れと必要なもの", category: "Repair_Warranty",
    answer: "修理受付フォームから申し込むと、引き取りの日時をご案内します。保証書（または購入履歴）をご用意ください。" },
  { urlName: "warranty", title: "保証期間と保証の内容", summary: "メーカー保証1年、延長保証は最長5年", category: "Repair_Warranty",
    answer: "メーカー保証はお買い上げから1年です。延長保証に加入している場合は最長5年まで無償で修理します。購入履歴があれば保証書がなくても対応できます。" },
  { urlName: "repair-cost", title: "修理の費用の目安", summary: "保証期間外の修理費用と見積もり", category: "Repair_Warranty",
    answer: "保証期間外の修理は、点検のうえお見積もりをお送りします。お見積もり後にキャンセルされた場合も費用はかかりません。" },
  { urlName: "password-reset", title: "パスワードを再設定する", summary: "ログイン画面の「パスワードをお忘れの方」から", category: "Membership",
    answer: "ログイン画面の「パスワードをお忘れの方」から、登録メールアドレスを入力してください。メールが届かない場合は、迷惑メール設定で madoguchi.example を許可してください。" },
  { urlName: "points", title: "ポイントが付与される時期", summary: "商品のお届けから14日後に付与されます", category: "Membership",
    answer: "ポイントは商品のお届けから14日後に付与されます。キャンセル・返品された注文には付与されません。" },
  { urlName: "unsubscribe", title: "退会の手続き", summary: "マイページの会員情報から退会できます", category: "Membership",
    answer: "マイページ › 会員情報 › 退会 から手続きできます。退会すると保有ポイントは失効します。" },
];
