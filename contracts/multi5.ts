/**
 * 多元智能五项客观题测评（multi5）题库、计分器与报告文案生成。
 *
 * 理论依据：本测评借鉴卡特尔（Cattell）流体智力与晶体智力理论，
 * 以「演绎推理、细节感知、数字计算、词义理解、空间定向」五项可客观
 * 评量的基础认知能力为维度，采用有唯一正确答案的客观题施测；
 * 结果反映当前学业相关认知能力的表现水平，而非智力高低的定论。
 *
 * 前后端共享：纯类型、纯数据、纯函数，不依赖服务端或 React。
 */
import { stageOfGrade } from "./constants";

export type Multi5Key = "reasoning" | "detail" | "number" | "verbal" | "spatial";

/** 固定维序（题库分组、并列排序、结果展示均以此为基准顺序）。 */
export const MULTI5_DIM_ORDER: Multi5Key[] = ["reasoning", "detail", "number", "verbal", "spatial"];

/** 维度中文名。 */
export const MULTI5_DIM_LABEL: Record<Multi5Key, string> = {
  reasoning: "演绎推理",
  detail: "细节感知",
  number: "数字计算",
  verbal: "词义理解",
  spatial: "空间定向",
};

export type Multi5Question = {
  no: number;
  dim: Multi5Key;
  text: string;
  /** 四个选项。 */
  options: [string, string, string, string];
  /** 正确选项下标（仅服务端/计分可见，questions 接口下发时剔除）。 */
  answer: 0 | 1 | 2 | 3;
};

/** 下发给客户端的题干（不含答案；v233 起末尾附加「这题我不会」，共 5 个选项）。 */
export type Multi5PublicQuestion = Omit<Multi5Question, "answer" | "options"> & {
  options: [string, string, string, string, string];
};

export type Multi5Result = {
  /** 每维得分（该维正确数/题数*100，取整，0-100；v234 起答对题按时间系数加权）。 */
  dims: Record<Multi5Key, number>;
  /** 综合水平：五维均值（取整，0-100）。 */
  overall: number;
  /** 细心指数：全卷答题正确率（取整，0-100；不受时间系数影响）。 */
  carefulIndex: number;
  /** 每维答对数 / 题数明细（v234 起新增 weighted = 时间加权后的得分题数）。 */
  perDim: { key: Multi5Key; correct: number; weighted?: number; total: number; dontKnow?: number }[];
  /** v176：施测学段版本（小学/初中/高中），旧结果无此字段视为初中版。 */
  stage?: string;
  /** v234：是否启用了作答时间系数（有逐题计时数据才为 true，旧记录为 false）。 */
  timeFactorUsed?: boolean;
  /** v234：平均作答用时（秒/题，仅统计本次有计时记录的题）。 */
  avgSecPerQ?: number;
};

export type Multi5Band = "优秀" | "良好" | "中等" | "待提升";

export type Multi5DimReport = {
  key: Multi5Key;
  label: string;
  score: number;
  band: Multi5Band;
  feature: string;
  evalPoints: string[];
  studyAdvice: string[];
  careerAdvice: string[];
  growthAdvice: string[];
};

export type Multi5Report = {
  overall: number;
  carefulIndex: number;
  topKey: Multi5Key;
  theoryNote: string;
  dims: Multi5DimReport[];
};

/* ---------------- 题库（每维 8 题，按维度分组，难度有梯度） ---------------- */

type Multi5BankItem = { text: string; options: [string, string, string, string]; answer: 0 | 1 | 2 | 3 };

/** 初中学段题库（沿用原有 40 题，历史结果均按此版本计分）。 */
const BANK_JUNIOR: Record<Multi5Key, Multi5BankItem[]> = {
  reasoning: [
    { text: "找规律填数：2，4，8，16，（ ）", options: ["30", "32", "34", "36"], answer: 1 },
    { text: "找规律填数：1，1，2，3，5，8，（ ）", options: ["11", "12", "13", "14"], answer: 2 },
    { text: "找规律填数：3，6，11，18，27，（ ）", options: ["36", "37", "38", "39"], answer: 2 },
    { text: "已知「所有的猫都是动物」，「咪咪是一只猫」，那么可以推出（ ）", options: ["咪咪是动物", "咪咪不是动物", "所有动物都是猫", "无法确定"], answer: 0 },
    { text: "甲比乙高，乙比丙高，那么（ ）", options: ["丙比甲高", "甲比丙高", "甲和丙一样高", "无法比较"], answer: 1 },
    { text: "学校规定：如果今天下雨，运动会就取消。今天下雨了，那么（ ）", options: ["运动会照常举行", "运动会取消", "运动会推迟到明天", "无法确定"], answer: 1 },
    { text: "找规律填数：1，4，9，16，25，（ ）", options: ["30", "32", "35", "36"], answer: 3 },
    { text: "「苹果」之于「苹果树」，如同「葡萄」之于（ ）", options: ["葡萄酒", "葡萄藤", "葡萄干", "葡萄园"], answer: 1 },
  ],
  detail: [
    { text: "下面哪一组数字与「5836247」完全相同？", options: ["5836247", "5836274", "5832647", "5863247"], answer: 0 },
    { text: "下面哪一组数字与「9461283」完全相同？", options: ["9461238", "9416283", "9461283", "9462183"], answer: 2 },
    { text: "在数字串「68696686」中，数字 6 出现了几次？", options: ["4 次", "5 次", "6 次", "7 次"], answer: 1 },
    { text: "下列词语中没有错别字的一项是（ ）", options: ["按装", "松驰", "部署", "振惊"], answer: 2 },
    { text: "「慢慢___走」中应填入（ ）", options: ["的", "得", "地", "着"], answer: 2 },
    { text: "「自___」一词中应填入（ ）", options: ["已", "己", "巳", "以"], answer: 1 },
    { text: "下列英语单词拼写正确的一项是（ ）", options: ["recieve", "riceive", "receve", "receive"], answer: 3 },
    { text: "下列诗句与「春风又绿江南岸」完全相同的一项是（ ）", options: ["春风又绿江南岸", "春风又绿江南坡", "春风又渡江南岸", "春分又绿江南岸"], answer: 0 },
  ],
  number: [
    { text: "36 + 47 = （ ）", options: ["81", "82", "83", "84"], answer: 2 },
    { text: "25 × 4 = （ ）", options: ["75", "90", "100", "125"], answer: 2 },
    { text: "1/2 + 1/4 = （ ）", options: ["1/6", "2/6", "3/4", "1/4"], answer: 2 },
    { text: "一本书 240 页，每天看 30 页，（ ）天可以看完", options: ["6 天", "7 天", "8 天", "9 天"], answer: 2 },
    { text: "0.3 + 0.45 = （ ）", options: ["0.48", "0.75", "0.72", "0.78"], answer: 1 },
    { text: "8 × 12 = （ ）", options: ["86", "92", "96", "108"], answer: 2 },
    { text: "一件商品原价 80 元，打八折后的价格是（ ）", options: ["56 元", "60 元", "64 元", "72 元"], answer: 2 },
    { text: "144 ÷ 12 = （ ）", options: ["11", "12", "13", "14"], answer: 1 },
  ],
  verbal: [
    { text: "「高兴」的近义词是（ ）", options: ["难过", "开心", "生气", "害怕"], answer: 1 },
    { text: "「光明」的反义词是（ ）", options: ["明亮", "温暖", "黑暗", "寒冷"], answer: 2 },
    { text: "「崎岖」一词的意思是（ ）", options: ["平坦宽阔", "山路不平", "风景优美", "人烟稀少"], answer: 1 },
    { text: "「持之以恒」中的「恒」意思是（ ）", options: ["常常", "很快", "暂时", "恒心、长久"], answer: 3 },
    { text: "「他做事总是半途而废」中「半途而废」的意思是（ ）", options: ["做到一半就放弃", "路上走了一半", "事情做得很快", "先休息再继续"], answer: 0 },
    { text: "下列词语中，感情色彩与其他三个不同的是（ ）", options: ["勤奋", "懒惰", "认真", "勇敢"], answer: 1 },
    { text: "「亡羊补牢」这个成语告诉我们（ ）", options: ["羊丢了就再也找不回来", "出了问题及时补救还不算晚", "修羊圈要趁羊没丢", "做事不要太着急"], answer: 1 },
    { text: "「幽静」的近义词是（ ）", options: ["喧闹", "热闹", "安静", "繁华"], answer: 2 },
  ],
  spatial: [
    { text: "一个箭头指向右方，把它顺时针旋转 90° 后，箭头指向（ ）", options: ["上", "下", "左", "右"], answer: 1 },
    { text: "把一张正方形纸对折一次、再对折一次，展开后折痕把纸分成了（ ）份", options: ["2 份", "3 份", "4 份", "5 份"], answer: 2 },
    { text: "一个正方体一共有（ ）个面", options: ["4 个", "5 个", "6 个", "8 个"], answer: 2 },
    { text: "从镜子里看钟面显示 3:00，实际时间是（ ）", options: ["3:00", "6:00", "9:00", "12:00"], answer: 2 },
    { text: "一排有 8 个小朋友，小明左边有 3 人，那么他右边有（ ）人", options: ["3 人", "4 人", "5 人", "6 人"], answer: 1 },
    { text: "一个圆柱体，从上往下看，看到的形状是（ ）", options: ["长方形", "圆形", "三角形", "正方形"], answer: 1 },
    { text: "你面向北方站立，右手边是（ ）方", options: ["东", "南", "西", "北"], answer: 0 },
    { text: "骰子相对两面的点数之和都是 7，如果上面是 2 点，那么下面是（ ）点", options: ["3 点", "4 点", "5 点", "6 点"], answer: 2 },
  ],
};

/**
 * v176 学段分卷：小学版（更直观、生活化、低抽象度）。
 * 每维 8 题，与初中/高中版同结构、同计分口径，便于跨年段对比。
 */
const BANK_PRIMARY: Record<Multi5Key, Multi5BankItem[]> = {
  reasoning: [
    { text: "找规律填数：1，3，5，7，（ ）", options: ["6", "8", "9", "10"], answer: 1 },
    { text: "找规律填数：5，10，15，20，（ ）", options: ["21", "24", "25", "30"], answer: 2 },
    { text: "小猫比小兔重，小狗比小猫重。最重的是（ ）", options: ["小猫", "小兔", "小狗", "一样重"], answer: 2 },
    { text: "「所有的花都会开放，这朵是花」，那么可以知道（ ）", options: ["这朵花会开放", "这朵花不会开放", "所有的花都是这一朵", "无法确定"], answer: 0 },
    { text: "小明先向前走 3 步，又向后退 1 步，现在他比起点（ ）", options: ["靠前 2 步", "靠后 2 步", "原地不动", "靠前 4 步"], answer: 0 },
    { text: "找规律填图形：○△○△○，接下来是（ ）", options: ["△", "○", "□", "☆"], answer: 0 },
    { text: "「鱼」之于「水」，如同「鸟」之于（ ）", options: ["大地", "天空", "森林", "白云"], answer: 1 },
    { text: "找规律填数：1，2，4，7，11，（ ）", options: ["14", "15", "16", "17"], answer: 2 },
  ],
  detail: [
    { text: "下面哪一组数字与「3562」完全相同？", options: ["3562", "3652", "3526", "3265"], answer: 0 },
    { text: "下面哪一组数字与「8043」完全相同？", options: ["8403", "8034", "8043", "8430"], answer: 2 },
    { text: "在数字串「7778777」中，数字 7 出现了（ ）次", options: ["5 次", "6 次", "7 次", "8 次"], answer: 1 },
    { text: "下列词语中书写正确的一项是（ ）", options: ["蓝球", "工俱", "火车", "以经"], answer: 2 },
    { text: "「认真___写字」中应填入（ ）", options: ["的", "地", "得", "着"], answer: 1 },
    { text: "「自___」一词中应填入（ ）", options: ["已", "己", "巳", "以"], answer: 1 },
    { text: "下列英语单词拼写正确的一项是（ ）", options: ["cta", "tac", "cat", "atc"], answer: 2 },
    { text: "下列诗句与「床前明月光」完全相同的一项是（ ）", options: ["床前明月光", "床前明月花", "床月明月光", "窗前明月光"], answer: 0 },
  ],
  number: [
    { text: "23 + 45 = （ ）", options: ["66", "67", "68", "69"], answer: 2 },
    { text: "6 × 7 = （ ）", options: ["40", "42", "44", "48"], answer: 1 },
    { text: "10 - 4 = （ ）", options: ["4", "5", "6", "7"], answer: 2 },
    { text: "3 元 5 角等于（ ）角", options: ["30 角", "32 角", "35 角", "53 角"], answer: 2 },
    { text: "100 里面有（ ）个十", options: ["1 个", "10 个", "100 个", "1000 个"], answer: 1 },
    { text: "72 ÷ 8 = （ ）", options: ["8", "9", "7", "6"], answer: 1 },
    { text: "一根绳子长 2 米，剪去 50 厘米，还剩（ ）厘米", options: ["100 厘米", "150 厘米", "180 厘米", "50 厘米"], answer: 1 },
    { text: "找规律填数：2，4，8，16，（ ）", options: ["24", "30", "32", "36"], answer: 2 },
  ],
  verbal: [
    { text: "「好看」的近义词是（ ）", options: ["美丽", "难看", "寒冷", "高大"], answer: 0 },
    { text: "「白」的反义词是（ ）", options: ["亮", "灰", "黑", "净"], answer: 2 },
    { text: "「聚精会神」的意思是（ ）", options: ["精神高度集中", "身体非常疲劳", "心里特别高兴", "动作十分迅速"], answer: 0 },
    { text: "「清晨」的近义词是（ ）", options: ["夜晚", "早晨", "中午", "傍晚"], answer: 1 },
    { text: "「一边唱歌一边跳舞」里的「一边…一边…」表示（ ）", options: ["两个动作同时进行", "一个先做一个后做", "只能选一个做", "动作停止了"], answer: 0 },
    { text: "下列词语中，感情色彩与其他三个不同的是（ ）", options: ["懒惰", "马虎", "骄傲", "勤奋"], answer: 3 },
    { text: "「守株待兔」这个故事告诉我们（ ）", options: ["兔子很容易捡到", "树桩能招来兔子", "不主动努力只想碰运气，是不会有收获的", "种田是一件很轻松的事"], answer: 2 },
    { text: "「宽敞」的反义词是（ ）", options: ["明亮", "干净", "狭窄", "高大"], answer: 2 },
  ],
  spatial: [
    { text: "太阳每天从（ ）方升起", options: ["西", "南", "东", "北"], answer: 2 },
    { text: "一个正方形有（ ）条边", options: ["3 条", "4 条", "5 条", "6 条"], answer: 1 },
    { text: "你面向南方站立，你的后面是（ ）方", options: ["东", "西", "南", "北"], answer: 3 },
    { text: "一个三角形有（ ）个角", options: ["2 个", "3 个", "4 个", "5 个"], answer: 1 },
    { text: "镜子里看到的左右方向，与实际是（ ）", options: ["相同的", "相反的", "没有规律", "有时相同有时相反"], answer: 1 },
    { text: "把一张圆形纸对折一次再打开，折痕把圆分成（ ）", options: ["两个半圆", "两个正方形", "两个三角形", "两个长方形"], answer: 0 },
    { text: "一排 5 个小朋友，小红排在第 3 个，她后面有（ ）人", options: ["1 人", "2 人", "3 人", "4 人"], answer: 1 },
    { text: "地图通常是「上北下南，左西右东」，那么地图的上方表示（ ）方", options: ["南", "北", "东", "西"], answer: 1 },
  ],
};

/**
 * v176 学段分卷：高中版（更抽象：三段论/必要条件/否定后件、高中数学、成语典故与语病、立体几何与解析几何）。
 */
const BANK_SENIOR: Record<Multi5Key, Multi5BankItem[]> = {
  reasoning: [
    { text: "找规律填数：2，6，12，20，30，（ ）", options: ["36", "40", "42", "48"], answer: 2 },
    { text: "找规律填数：2，3，5，9，17，（ ）", options: ["31", "32", "33", "34"], answer: 2 },
    { text: "「所有金属都能导电，铜是金属」，由此可以推出（ ）", options: ["铜能导电", "铜不能导电", "能导电的都是金属", "无法确定"], answer: 0 },
    { text: "「只有年满 18 周岁，才拥有选举权」。已知小李拥有选举权，那么（ ）", options: ["小李一定年满 18 周岁", "小李不一定满 18 周岁", "小李没有选举权", "无法判断"], answer: 0 },
    { text: "「如果努力学习，成绩就会进步」。已知小李的成绩没有进步，那么可以推出（ ）", options: ["小李很努力", "小李没有努力学习", "小李的成绩会一直退步", "无法判断"], answer: 1 },
    { text: "找规律填数：3，5，9，15，23，（ ）", options: ["30", "31", "33", "35"], answer: 2 },
    { text: "「医生」之于「医院」，如同「教师」之于（ ）", options: ["教室", "学生", "学校", "课本"], answer: 2 },
    { text: "「有些学生是团员，所有团员都佩戴团徽」，由此可以推出（ ）", options: ["所有学生都佩戴团徽", "有些学生佩戴团徽", "佩戴团徽的都是学生", "没有团员佩戴团徽"], answer: 1 },
  ],
  detail: [
    { text: "下面哪一组数字与「8642093175」完全相同？", options: ["8642093175", "8642903175", "8642093751", "8462093175"], answer: 0 },
    { text: "在数字串「885888」中，数字 8 出现了（ ）次", options: ["4 次", "5 次", "6 次", "3 次"], answer: 1 },
    { text: "下列词语中书写正确的一项是（ ）", options: ["一如既往", "一如即往", "一如继往", "一如暨往"], answer: 0 },
    { text: "「不以为然」中的「然」意思是（ ）", options: ["然后", "对、正确", "然而", "这样"], answer: 1 },
    { text: "下列词语中书写正确的一项是（ ）", options: ["再接再厉", "再接再励", "再接再历", "再接再砺"], answer: 0 },
    { text: "下列英语单词拼写正确的一项是（ ）", options: ["necesary", "necessary", "neccessary", "necassary"], answer: 1 },
    { text: "下列诗句与「无边落木萧萧下，不尽长江滚滚来」完全相同的一项是（ ）", options: ["无边落木萧萧下，不尽长江滚滚来", "无边落木箫箫下，不尽长江滚滚来", "无边落木萧萧下，不尽长江衮衮来", "无边落木潇潇下，不尽长江滚滚来"], answer: 0 },
    { text: "下列句子中没有语病的一项是（ ）", options: ["通过这次活动，使我明白了合作的重要。", "能否取得好成绩，关键在于平时要努力学习。", "我们要养成爱读书、读好书的习惯。", "他经常回忆过去的往事，感慨良多。"], answer: 2 },
  ],
  number: [
    { text: "lg 100 = （ ）", options: ["1", "2", "10", "100"], answer: 1 },
    { text: "等差数列首项为 2、公差为 3，第 5 项是（ ）", options: ["12", "13", "14", "15"], answer: 2 },
    { text: "向量 a = (1, 2)，向量 b = (3, -1)，则 a + b = （ ）", options: ["(4, 1)", "(3, 2)", "(2, 3)", "(4, -3)"], answer: 0 },
    { text: "掷一枚均匀骰子，掷出偶数点的概率是（ ）", options: ["1/6", "1/3", "1/2", "2/3"], answer: 2 },
    { text: "已知 f(x) = x²，则 f(3) = （ ）", options: ["3", "6", "9", "27"], answer: 2 },
    { text: "等比数列 2，6，18，（ ）", options: ["30", "36", "54", "72"], answer: 2 },
    { text: "sin 30° = （ ）", options: ["1/2", "√2/2", "√3/2", "1"], answer: 0 },
    { text: "已知 f(x) = x³，则导数 f′(x) = （ ）", options: ["x²", "3x²", "3x", "2x"], answer: 1 },
  ],
  verbal: [
    { text: "「耳濡目染」中「濡」的意思是（ ）", options: ["沾染、受影响", "滋润", "流水", "停滞"], answer: 0 },
    { text: "下列句子中成语使用恰当的一项是（ ）", options: ["他是莘莘学子中的一员，学习非常刻苦。", "这部小说的结尾差强人意，让人失望透顶。", "面对损害公共利益的行为，我们不能熟视无睹。", "他义愤填膺地表扬了拾金不昧的同学。"], answer: 2 },
    { text: "「不刊之论」的意思是（ ）", options: ["不能刊登的言论", "不可改动、内容正确的言论", "尚未发表的言论", "篇幅很短的言论"], answer: 1 },
    { text: "「望其项背」通常用于否定句，意思是（ ）", options: ["看得见对方的后背", "能够赶得上、比得上", "远远地落在后面", "紧随其后"], answer: 1 },
    { text: "「为了达成共识，双方必须加强___。」中应填入（ ）", options: ["沟通", "勾通", "串同", "连通"], answer: 0 },
    { text: "「汗牛充栋」形容的是（ ）", options: ["汗水很多", "藏书非常丰富", "房屋高大宽敞", "车马往来众多"], answer: 1 },
    { text: "「抛砖引玉」属于（ ）", options: ["敬辞", "谦辞", "贬义词", "中性词"], answer: 1 },
    { text: "下列词语中，感情色彩与其他三个不同的是（ ）", options: ["狡猾", "奸诈", "虚伪", "聪明"], answer: 3 },
  ],
  spatial: [
    { text: "圆柱体的主视图（从正面平视）是（ ）", options: ["圆形", "长方形", "三角形", "梯形"], answer: 1 },
    { text: "一个正方体一共有（ ）条棱", options: ["6 条", "8 条", "12 条", "16 条"], answer: 2 },
    { text: "平面向量 (0, -3) 的方向指向（ ）", options: ["上方", "下方", "左方", "右方"], answer: 1 },
    { text: "直线 y = -x + 1 的图像不经过第（ ）象限", options: ["一", "二", "三", "四"], answer: 2 },
    { text: "用一个平面去截球体，截面是（ ）", options: ["圆", "椭圆", "三角形", "梯形"], answer: 0 },
    { text: "一个正四面体一共有（ ）个顶点", options: ["3 个", "4 个", "5 个", "6 个"], answer: 1 },
    { text: "把抛物线 y = x² 绕 y 轴旋转一周，得到的几何体是（ ）", options: ["球面", "抛物面", "圆柱面", "圆锥面"], answer: 1 },
    { text: "一支箭头指向右方，先顺时针旋转 90°，再顺时针旋转 90°，最终指向（ ）", options: ["上方", "右方", "下方", "左方"], answer: 3 },
  ],
};

/** v176 三套学段题库。 */
const BANKS: Record<"小学" | "初中" | "高中", Record<Multi5Key, Multi5BankItem[]>> = {
  小学: BANK_PRIMARY,
  初中: BANK_JUNIOR,
  高中: BANK_SENIOR,
};

/**
 * v233 通用版题库：不依赖学科知识，以生活场景、图形规律、日常逻辑出题，
 * 同一套题适用于各学段（难度梯度让不同水平学生都能被区分）。
 * 已按学段分卷施测的历史结果仍用旧卷还原，见 multi5QuestionsFor 的 stage 分支。
 */
const BANK_COMMON: Record<Multi5Key, Multi5BankItem[]> = {
  reasoning: [
    { text: "找规律填数：1，3，5，7，（ ）", options: ["8", "9", "10", "11"], answer: 1 },
    { text: "找规律填数：2，4，8，16，（ ）", options: ["24", "32", "20", "18"], answer: 1 },
    { text: "找规律填数：1，2，4，7，11，（ ）", options: ["15", "16", "17", "14"], answer: 1 },
    { text: "找规律填数：5，8，14，23，（ ）", options: ["32", "35", "38", "41"], answer: 1 },
    { text: "已知「所有的花都有花瓣」，「这株植物有花瓣」，那么可以推出（ ）", options: ["这株植物是花", "这株植物不是花", "不能确定它是不是花", "所有的花瓣都属于花"], answer: 2 },
    { text: "「如果今天下雨，小明就不去跑步。」已知小明今天去跑步了，那么今天（ ）", options: ["下雨了", "没下雨", "下了一小会儿雨", "无法确定"], answer: 1 },
    { text: "甲、乙、丙三人比身高：甲比乙高，丙比乙矮。三人中最矮的是（ ）", options: ["甲", "乙", "丙", "无法确定"], answer: 2 },
    { text: "「书」是用来「阅读」的，如同「画笔」是用来（ ）的", options: ["绘画", "调色", "收藏", "送礼"], answer: 0 },
  ],
  detail: [
    { text: "下面哪一组数字与「4721」完全相同？", options: ["4721", "4712", "4271", "4127"], answer: 0 },
    { text: "下面哪一组数字与「83947」完全相同？", options: ["83974", "89347", "83947", "83497"], answer: 2 },
    { text: "在数字串「68586858」中，数字 8 出现了（ ）次", options: ["3 次", "4 次", "5 次", "6 次"], answer: 1 },
    { text: "下面哪一组数字与「582094」完全相同？", options: ["582094", "528094", "580294", "582904"], answer: 0 },
    { text: "在符号串「☆☆★☆☆」中，不一样的符号「★」排在第（ ）个", options: ["第 2 个", "第 3 个", "第 4 个", "第 5 个"], answer: 1 },
    { text: "在数字串「377373」中，数字 3 出现了（ ）次", options: ["2 次", "3 次", "4 次", "5 次"], answer: 1 },
    { text: "下列四组排列中，与其他三组规律不同的是（ ）", options: ["红蓝红蓝", "绿黄绿黄", "黑白白白", "紫橙紫橙"], answer: 2 },
    { text: "「小明和小红一起去上学，路上又遇到了小方」这句话中，「小」字一共出现了（ ）次", options: ["3 次", "4 次", "5 次", "6 次"], answer: 0 },
  ],
  number: [
    { text: "36 + 47 = （ ）", options: ["81", "82", "83", "84"], answer: 2 },
    { text: "100 - 37 = （ ）", options: ["63", "73", "67", "53"], answer: 0 },
    { text: "15 ÷ 3 = （ ）", options: ["3", "4", "5", "6"], answer: 2 },
    { text: "18 × 6 = （ ）", options: ["98", "106", "108", "116"], answer: 2 },
    { text: "买 3 支笔，每支 4 元，付了 20 元，应找回（ ）", options: ["8 元", "9 元", "10 元", "12 元"], answer: 0 },
    { text: "一件商品 60 元，每件半价，买两件一共要（ ）", options: ["90 元", "60 元", "100 元", "120 元"], answer: 1 },
    { text: "一杯果汁先喝掉一半，再喝掉剩下的一半，杯中还剩（ ）", options: ["1/2", "1/4", "1/8", "没有了"], answer: 1 },
    { text: "把 28 颗糖平均分给 4 个小朋友，每人分到（ ）颗", options: ["6 颗", "7 颗", "8 颗", "9 颗"], answer: 1 },
  ],
  verbal: [
    { text: "「高兴」的反义词是（ ）", options: ["难过", "开心", "兴奋", "平静"], answer: 0 },
    { text: "「迫不及待」的意思是（ ）", options: ["等不及了", "很害怕", "非常高兴", "走不动了"], answer: 0 },
    { text: "「商量」最接近的意思是（ ）", options: ["讨论", "命令", "宣布", "告别"], answer: 0 },
    { text: "「一心一意」的意思是（ ）", options: ["专心致志", "粗心大意", "兴高采烈", "胆小害怕"], answer: 0 },
    { text: "「迟到」的反义词是（ ）", options: ["早退", "准时", "请假", "缺席"], answer: 1 },
    { text: "「谦虚」的意思是（ ）", options: ["骄傲", "不自满", "胆小", "冷淡"], answer: 1 },
    { text: "「这件事说来话长，一言难尽」这句话表示（ ）", options: ["事情一句话就能说完", "事情较复杂，短时间说不清", "事情已经结束了", "说话的人不想讲"], answer: 1 },
    { text: "下列词语中，与其他三个不同的是（ ）", options: ["美丽", "漂亮", "丑陋", "好看"], answer: 2 },
  ],
  spatial: [
    { text: "你面向东方站立，你的背后是（ ）方", options: ["西", "南", "北", "东"], answer: 0 },
    { text: "把一张正方形纸对折一次、再对折一次，展开后被折痕分成（ ）", options: ["2 份", "3 份", "4 份", "8 份"], answer: 2 },
    { text: "一排 6 个苹果，从左边数第 3 个，从右边数是第（ ）个", options: ["第 3 个", "第 4 个", "第 5 个", "第 6 个"], answer: 1 },
    { text: "一支箭头指向正上方，把它顺时针旋转 90° 后，箭头指向（ ）", options: ["左方", "右方", "上方", "下方"], answer: 3 },
    { text: "你对着镜子举起右手，镜子里的人看起来举的是（ ）", options: ["右手", "左手", "两只手", "没有举"], answer: 1 },
    { text: "一个圆柱形水杯，从正上方往下看，看到的形状是（ ）", options: ["圆形", "方形", "长方形", "三角形"], answer: 0 },
    { text: "骰子相对两面的点数之和都是 7，如果朝上一面是 3 点，那么朝下的一面是（ ）", options: ["2 点", "3 点", "4 点", "5 点"], answer: 2 },
    { text: "地图按「上北下南、左西右东」绘制，学校在家的右上方，那么学校在家的（ ）方向", options: ["东北", "东南", "西北", "西南"], answer: 0 },
  ],
};

/**
 * v305 初一版题库：面向七年级认知水平（有理数与负数运算、一元一次方程、
 * 几何图形初步与平行线、初中语文成语与语病初步、较长信息比对、坐标与镜像）。
 * 每维 8 题，与通用卷同结构、同计分口径；历史「通用」卷继续用于还原旧结果。
 */
const BANK_G7: Record<Multi5Key, Multi5BankItem[]> = {
  reasoning: [
    { text: "找规律填数：2，0，-2，-4，（ ）", options: ["-8", "-6", "-4", "-2"], answer: 1 },
    { text: "找规律填数：2，5，10，17，26，（ ）", options: ["35", "36", "37", "38"], answer: 2 },
    { text: "已知「所有的奇数都不能被 2 整除」，「15 是奇数」，那么可以推出（ ）", options: ["15 不能被 2 整除", "15 能被 2 整除", "所有不能被 2 整除的数都是奇数", "无法确定"], answer: 0 },
    { text: "「如果两个角是对顶角，那么这两个角相等」。已知 ∠1 和 ∠2 是对顶角，那么（ ）", options: ["∠1 大于 ∠2", "∠1 ＝ ∠2", "∠1 与 ∠2 互补", "无法确定"], answer: 1 },
    { text: "甲、乙、丙、丁四人赛跑：甲比乙先到，丙在乙之后到达，但又在丁之前到达。最后到达的是（ ）", options: ["甲", "乙", "丙", "丁"], answer: 3 },
    { text: "「温度计」是用来「测量温度」的，如同「天平」是用来（ ）的", options: ["称量质量", "测量长度", "计算时间", "夹持物体"], answer: 0 },
    { text: "某班共有 40 名学生，其中男生 25 名，由此可以推出（ ）", options: ["女生有 15 名", "女生比男生多", "男生占全班的 3/4", "无法确定女生人数"], answer: 0 },
    { text: "「只有登记过的同学才能借阅图书」。已知小华借到了书，那么（ ）", options: ["小华登记过", "小华没有登记", "小华是图书管理员", "无法确定"], answer: 0 },
  ],
  detail: [
    { text: "下面哪一组数字与「7402938156」完全相同？", options: ["7402938156", "7402398156", "7402938516", "7042938156"], answer: 0 },
    { text: "在数字串「9696996696」中，数字 6 出现了（ ）次", options: ["4 次", "5 次", "6 次", "7 次"], answer: 1 },
    { text: "下列词语中没有错别字的一项是（ ）", options: ["再接再励", "变本加厉", "谈笑风声", "世外桃园"], answer: 1 },
    { text: "「他高兴___跳了起来」中应填入（ ）", options: ["的", "地", "得", "着"], answer: 1 },
    { text: "下列英语单词拼写正确的一项是（ ）", options: ["enviroment", "environment", "envirnment", "envirement"], answer: 1 },
    { text: "下列诗句与「海内存知己，天涯若比邻」完全相同的一项是（ ）", options: ["海内存知己，天涯若比邻", "海内存知已，天涯若比邻", "海内存知己，天涯若比粼", "海内存知己，天崖若比邻"], answer: 0 },
    { text: "下列词语与「江山代有才人出，各领风骚数百年」完全相同的一项是（ ）", options: ["江山代有才人出，各领风骚数百年", "江山代有人才出，各领风骚数百年", "江山代有才人出，各领风搔数百年", "江山带代有才人出，各领风骚数百年"], answer: 0 },
    { text: "「我的同桌小明是个爱读书的人，他的书包里每天都装着一本课外书」这句话中，「书」字一共出现了（ ）次", options: ["2 次", "3 次", "4 次", "5 次"], answer: 1 },
  ],
  number: [
    { text: "(-3) + 5 = （ ）", options: ["-2", "2", "8", "-8"], answer: 1 },
    { text: "(-2) × 3 = （ ）", options: ["6", "-6", "-5", "5"], answer: 1 },
    { text: "1/2 - 1/3 = （ ）", options: ["1/6", "1/5", "2/5", "5/6"], answer: 0 },
    { text: "解方程 2x + 3 = 11，得 x = （ ）", options: ["3", "4", "5", "7"], answer: 1 },
    { text: "某班 50 人，男生占 40%，男生有（ ）人", options: ["15 人", "20 人", "25 人", "30 人"], answer: 1 },
    { text: "|-5| + 3 = （ ）", options: ["-2", "2", "8", "5"], answer: 2 },
    { text: "一件商品原价 120 元，先涨价 10% 再降价 10%，现价是（ ）", options: ["120 元", "118.8 元", "119 元", "121 元"], answer: 1 },
    { text: "3/4 ÷ 1/8 = （ ）", options: ["3/32", "1/6", "6", "3/4"], answer: 2 },
  ],
  verbal: [
    { text: "「精益求精」中「益」的意思是（ ）", options: ["好处", "更加", "增加", "利益"], answer: 1 },
    { text: "下列句子中成语使用恰当的一项是（ ）", options: ["他上课总是全神贯注，从不走神。", "他做事拖泥带水，效率极高。", "这部恐怖片让观众忍俊不禁。", "他的演讲夸夸其谈，令大家十分佩服。"], answer: 0 },
    { text: "「预料」与下列哪个词意思最接近（ ）", options: ["预测", "预防", "预感", "预算"], answer: 0 },
    { text: "「随着」最接近的意思是（ ）", options: ["跟随", "追赶", "顺从", "迎接"], answer: 0 },
    { text: "「我们既要看到成绩，___要看到不足。」中应填入（ ）", options: ["又", "才", "再", "却"], answer: 0 },
    { text: "「慷慨」的反义词是（ ）", options: ["吝啬", "豪爽", "大方", "激昂"], answer: 0 },
    { text: "「这篇文章的结尾意味深长」中「意味深长」的意思是（ ）", options: ["味道很好闻", "含义深刻，耐人寻味", "篇幅很长", "感情很激动"], answer: 1 },
    { text: "下列词语中，感情色彩与其他三个不同的是（ ）", options: ["鼓励", "怂恿", "鼓舞", "激励"], answer: 1 },
  ],
  spatial: [
    { text: "一个箭头指向左方，把它顺时针旋转 90° 后，箭头指向（ ）", options: ["上方", "下方", "左方", "右方"], answer: 0 },
    { text: "正方体的表面展开图一共有（ ）种不同形状", options: ["8 种", "9 种", "10 种", "11 种"], answer: 3 },
    { text: "你面向西北方站立，你的背后是（ ）方向", options: ["东北", "东南", "西南", "正南"], answer: 1 },
    { text: "从正面平视一个圆锥体，看到的形状是（ ）", options: ["圆形", "三角形", "长方形", "梯形"], answer: 1 },
    { text: "直线 a、b 被直线 c 所截，一对同位角相等，那么直线 a 与 b（ ）", options: ["平行", "垂直", "相交但不垂直", "无法确定"], answer: 0 },
    { text: "点 P(-2, 3) 在平面直角坐标系的第（ ）象限", options: ["一", "二", "三", "四"], answer: 1 },
    { text: "把点 A(2, 1) 向右平移 3 个单位长度，得到的点坐标是（ ）", options: ["(5, 1)", "(-1, 1)", "(2, 4)", "(5, -2)"], answer: 0 },
    { text: "从镜子里看钟面显示 2:30，实际时间是（ ）", options: ["9:30", "10:30", "3:30", "5:30"], answer: 0 },
  ],
};

/**
 * v305 高一版题库：面向十年级认知水平（集合运算与逻辑、函数与指对数、
 * 三角与向量、数列与古典概型、立体与解析几何初步、高中语文成语语病与谦敬辞）。
 * 每维 8 题；历史「通用」卷继续用于还原旧结果。
 */
const BANK_G10: Record<Multi5Key, Multi5BankItem[]> = {
  reasoning: [
    { text: "已知集合 A = {1, 2, 3}，B = {2, 3, 4}，则 A ∩ B = （ ）", options: ["{1, 4}", "{2, 3}", "{1, 2, 3, 4}", "∅"], answer: 1 },
    { text: "命题「所有直角都相等」的否定是（ ）", options: ["所有直角都不相等", "存在一个直角不相等", "直角都互补", "无法否定"], answer: 1 },
    { text: "找规律填数：2，3，5，9，17，33，（ ）", options: ["63", "64", "65", "66"], answer: 2 },
    { text: "「如果 x ＞ 2，那么 x² ＞ 4」。已知 x² ≤ 4，那么（ ）", options: ["x ＞ 2", "x ≤ 2", "x ＝ 2", "x ＜ 0"], answer: 1 },
    { text: "「x = 1」是「x² = 1」的（ ）", options: ["充分不必要条件", "必要不充分条件", "充要条件", "既不充分也不必要条件"], answer: 0 },
    { text: "「如果甲是班长，那么乙是学习委员」；已知乙不是学习委员，那么（ ）", options: ["甲是班长", "甲不是班长", "乙是班长", "无法确定"], answer: 1 },
    { text: "「等差数列」有「等差中项」，如同「等比数列」有（ ）", options: ["等比中项", "公比", "中位数", "平均数"], answer: 0 },
    { text: "某校高一共有 800 名学生，参加数学社团的有 200 名，参加物理社团的有 150 名，两个社团都参加的有 50 名。参加社团的学生一共有（ ）名", options: ["300", "350", "400", "250"], answer: 0 },
  ],
  detail: [
    { text: "下面哪一组数字与「3075812946」完全相同？", options: ["3075812946", "3075182946", "3075812496", "3705812946"], answer: 0 },
    { text: "在数字串「2525525525」中，数字 5 出现了（ ）次", options: ["5 次", "6 次", "7 次", "4 次"], answer: 1 },
    { text: "下列词语中没有错别字的一项是（ ）", options: ["按部就班", "按步就班", "安部就班", "按步就搬"], answer: 0 },
    { text: "「差强人意」中「差」的意思是（ ）", options: ["不好", "差别", "稍微、大致", "错误"], answer: 2 },
    { text: "下列各句中，没有语病的一项是（ ）", options: ["通过开展这次活动，使同学们的团队意识增强了。", "能否取得好成绩，关键在于坚持不懈的努力。", "他不仅学习好，而且乐于助人，深受大家欢迎。", "为了防止这类事故不再发生，学校加强了管理。"], answer: 2 },
    { text: "下列英语单词拼写正确的一项是（ ）", options: ["accomodate", "accommodate", "acommodate", "accommadate"], answer: 1 },
    { text: "下列诗句与「沉舟侧畔千帆过，病树前头万木春」完全相同的一项是（ ）", options: ["沉舟侧畔千帆过，病树前头万木春", "沉舟侧板千帆过，病树前头万木春", "沉舟侧畔千帆过，病树前头万木村", "陈舟侧畔千帆过，病树前头万木春"], answer: 0 },
    { text: "「读书破万卷，下笔如有神」这联诗句中，「万」字出现了（ ）次", options: ["1 次", "2 次", "3 次", "4 次"], answer: 0 },
  ],
  number: [
    { text: "已知集合 M = {x | x² = 4}，则 M = （ ）", options: ["{2}", "{-2}", "{-2, 2}", "{4}"], answer: 2 },
    { text: "2³ × 2⁴ = （ ）", options: ["64", "128", "256", "16"], answer: 1 },
    { text: "lg 2 + lg 5 = （ ）", options: ["lg 7", "1", "10", "lg 3.5"], answer: 1 },
    { text: "已知 f(x) = 2x + 1，则 f(3) = （ ）", options: ["6", "7", "8", "9"], answer: 1 },
    { text: "等差数列 3，7，11，15，… 的第 6 项是（ ）", options: ["19", "22", "23", "27"], answer: 2 },
    { text: "向量 a = (1, 2)，向量 b = (3, -2)，则 a · b = （ ）", options: ["(4, 0)", "-1", "1", "(3, -4)"], answer: 1 },
    { text: "sin 60° = （ ）", options: ["1/2", "√2/2", "√3/2", "1"], answer: 2 },
    { text: "袋中有 3 个红球和 2 个白球，搅匀后任取 1 个，取到红球的概率是（ ）", options: ["1/3", "2/5", "3/5", "1/2"], answer: 2 },
  ],
  verbal: [
    { text: "下列句子中成语使用恰当的一项是（ ）", options: ["面对同学的请教，他不胜其烦地耐心讲解。", "这部小说情节跌宕起伏，引人入胜。", "他上课总是迟到，老师对此津津乐道。", "对于这些民间艺人，我们应当侧目而视。"], answer: 1 },
    { text: "「首当其冲」的意思是（ ）", options: ["冲在最前面", "最先受到攻击或遭遇灾难", "首先接受任务", "起主导作用"], answer: 1 },
    { text: "下列词语中，与「制约」意思最接近的是（ ）", options: ["限制", "控制", "阻止", "制衡"], answer: 0 },
    { text: "与「商榷」意思最接近的是（ ）", options: ["商讨", "决定", "嘲笑", "忽略"], answer: 0 },
    { text: "「他这种拾金不昧的行为，值得大家___。」中应填入（ ）", options: ["效仿", "照搬", "抄袭", "挪用"], answer: 0 },
    { text: "下列谦辞、敬辞使用恰当的一项是（ ）", options: ["拙作一篇，敬请斧正。", "你的大作我已拜读，请惠存。", "我家父身体硬朗，不劳挂念。", "我一定莅临贵校参观。"], answer: 0 },
    { text: "下列词语中，感情色彩与其他三个不同的是（ ）", options: ["慷慨", "吝啬", "小气", "抠门"], answer: 0 },
    { text: "「破釜沉舟」与下列哪个成语的结构最相近（ ）", options: ["卧薪尝胆", "一鼓作气", "画蛇添足", "守株待兔"], answer: 0 },
  ],
  spatial: [
    { text: "用一个平面去截圆柱，截面不可能是（ ）", options: ["圆", "长方形", "椭圆", "梯形"], answer: 3 },
    { text: "直线 y = 2x 的图象经过第（ ）象限", options: ["一、二", "一、三", "二、四", "一、四"], answer: 1 },
    { text: "点 (3, -4) 到原点的距离是（ ）", options: ["1", "5", "7", "25"], answer: 1 },
    { text: "圆 x² + y² = 9 的半径是（ ）", options: ["3", "6", "9", "81"], answer: 0 },
    { text: "把点 A(1, 2) 绕原点顺时针旋转 90°，得到的点坐标是（ ）", options: ["(2, -1)", "(-2, 1)", "(-1, 2)", "(1, -2)"], answer: 0 },
    { text: "正方体的体对角线长度是棱长的（ ）倍", options: ["√2", "√3", "2", "3"], answer: 1 },
    { text: "圆柱的轴截面（经过轴的截面）形状是（ ）", options: ["圆形", "长方形", "三角形", "梯形"], answer: 1 },
    { text: "直线 y = -x + 2 的倾斜角是（ ）", options: ["45°", "90°", "135°", "150°"], answer: 2 },
  ],
};

/** 多元智能五项施测学段。 */
export const MULTI5_STAGES = ["小学", "初中", "高中"] as const;
export type Multi5Stage = (typeof MULTI5_STAGES)[number];

/** v233 通用版标记：新施测一律使用通用卷，历史学段卷仅用于还原旧结果。 */
export const MULTI5_COMMON_STAGE = "通用";

/** v305 初一版/高一版标记：初中生按初一认知水平施测，高中生按高一认知水平施测。 */
export const MULTI5_STAGE_G7 = "初一";
export const MULTI5_STAGE_G10 = "高一";

/**
 * v305 按学生档案年级分流施测版本：初中（初一/初二/初三）→ 初一版，
 * 高中（高一/高二/高三）→ 高一版；小学与未知年级继续走通用卷。
 * 新作答按分流版本计分并存档，历史结果仍按其存档 stage 还原对应题库。
 */
export function multi5StageOfGrade(grade: string | null | undefined): string {
  const stage = stageOfGrade(grade ?? "");
  if (stage === "初中") return MULTI5_STAGE_G7;
  if (stage === "高中") return MULTI5_STAGE_G10;
  return MULTI5_COMMON_STAGE;
}

/**
 * 按学段取题库：v233 起 "通用" 走通用卷（新施测统一口径）；
 * v305 起 "初一"/"高一" 走对应新卷；小学/初中/高中仍返回旧卷（历史结果按作答时版本还原答题明细）。
 */
export function multi5QuestionsFor(stage: string | null | undefined): Multi5Question[] {
  if (stage === MULTI5_COMMON_STAGE) return bankToQuestions(BANK_COMMON);
  if (stage === MULTI5_STAGE_G7) return bankToQuestions(BANK_G7);
  if (stage === MULTI5_STAGE_G10) return bankToQuestions(BANK_G10);
  const bank = BANKS[(stage as Multi5Stage) ?? "初中"] ?? BANK_JUNIOR;
  return bankToQuestions(bank);
}

function bankToQuestions(bank: Record<Multi5Key, Multi5BankItem[]>): Multi5Question[] {
  return MULTI5_DIM_ORDER.flatMap((dim) => bank[dim].map((q) => ({ ...q, dim }))).map((q, i) => ({ ...q, no: i + 1 }));
}

/** 「这题我不会」选项文案（v233 起附加为每题第 5 个选项，下标 4）。 */
export const MULTI5_DONT_KNOW = "这题我不会";

/** 剔除答案并附加「这题我不会」选项后的公开题干（下发客户端用）。 */
export function toMulti5Public(q: Multi5Question): Multi5PublicQuestion {
  const { answer: _answer, ...rest } = q;
  return { ...rest, options: [...rest.options, MULTI5_DONT_KNOW] as Multi5PublicQuestion["options"] };
}

/** 多元智能五项客观题库（初中版）：40 道单选题，每维 8 题，按维度分组排列。 */
export const MULTI5_QUESTIONS: Multi5Question[] = multi5QuestionsFor("初中");

/** 每维题数。 */
export const MULTI5_PER_DIM = 8;

/* ---------------- 计分 ---------------- */

/** v234：作答时间系数参数——30 秒内答对不扣时间分，30→120 秒线性降到 0.6，之后兜底 0.6。 */
export const MULTI5_TIME_FULL_SEC = 30;
export const MULTI5_TIME_MAX_SEC = 120;
export const MULTI5_TIME_FLOOR = 0.6;

/** 单题作答秒数 → 时间系数（1.0 ~ 0.6）。 */
export function multi5TimeFactor(sec: number): number {
  if (!Number.isFinite(sec) || sec <= MULTI5_TIME_FULL_SEC) return 1;
  if (sec >= MULTI5_TIME_MAX_SEC) return MULTI5_TIME_FLOOR;
  const t = (sec - MULTI5_TIME_FULL_SEC) / (MULTI5_TIME_MAX_SEC - MULTI5_TIME_FULL_SEC);
  return Math.round((1 - t * (1 - MULTI5_TIME_FLOOR)) * 100) / 100;
}

/**
 * multi5 计分。answers[i]：第 i+1 题所选项下标（0-3 为作答，4=「这题我不会」）；长度须为 40。
 * - 选「这题我不会」不计对也不计错，该题从该维分母剔除（诚实作答不 punished，优于乱猜）；
 * - v234：传了 times（逐题作答秒数）时，答对题按时间系数加权（≤30s 不扣分，120s 及以上按 0.6），
 *   维度得分 = Σ(答对×时间系数) / 实际作答数 * 100；无 times（旧记录）按系数 1 计，分数口径不变；
 * - 细心指数只看对错、不受时间影响；
 * - 综合水平 = 五维均值（取整）。
 */
export function scoreMulti5For(stage: string | null | undefined, answers: number[], times?: number[]): Multi5Result {
  const QUESTIONS = multi5QuestionsFor(stage);
  if (answers.length !== QUESTIONS.length) {
    throw new Error(`多元智能五项测评题数应为 ${QUESTIONS.length}，实际 ${answers.length}`);
  }
  const correct: Record<Multi5Key, number> = { reasoning: 0, detail: 0, number: 0, verbal: 0, spatial: 0 };
  const rawCount: Record<Multi5Key, number> = { reasoning: 0, detail: 0, number: 0, verbal: 0, spatial: 0 };
  const total: Record<Multi5Key, number> = { reasoning: 0, detail: 0, number: 0, verbal: 0, spatial: 0 };
  const dontKnow: Record<Multi5Key, number> = { reasoning: 0, detail: 0, number: 0, verbal: 0, spatial: 0 };
  let rawCorrect = 0; // 不受时间系数影响的纯正确数（细心指数用）
  let timeSum = 0;
  let timeCount = 0;
  answers.forEach((raw, i) => {
    if (!Number.isInteger(raw) || raw < 0 || raw > 4) {
      throw new Error(`第 ${i + 1} 题的选项应在 0-4 之间，实际 ${raw}`);
    }
    const q = QUESTIONS[i];
    if (raw === 4) {
      dontKnow[q.dim] += 1;
      return;
    }
    total[q.dim] += 1;
    if (raw === q.answer) {
      rawCorrect += 1;
      rawCount[q.dim] += 1;
      const sec = times?.[i];
      const factor = sec != null && Number.isFinite(sec) ? multi5TimeFactor(sec) : 1;
      correct[q.dim] += factor;
      if (sec != null && Number.isFinite(sec) && sec > 0) {
        timeSum += sec;
        timeCount += 1;
      }
    }
  });
  const dims = MULTI5_DIM_ORDER.reduce((acc, key) => {
    acc[key] = total[key] === 0 ? 0 : Math.round((correct[key] / total[key]) * 100);
    return acc;
  }, {} as Record<Multi5Key, number>);
  const overall = Math.round(MULTI5_DIM_ORDER.reduce((s, k) => s + dims[k], 0) / MULTI5_DIM_ORDER.length);
  const attempted = MULTI5_DIM_ORDER.reduce((s, k) => s + total[k], 0);
  const carefulIndex = attempted === 0 ? 0 : Math.round((rawCorrect / attempted) * 100);
  const perDim = MULTI5_DIM_ORDER.map((key) => ({
    key,
    correct: rawCount[key],
    weighted: Math.round(correct[key] * 100) / 100,
    total: total[key],
    dontKnow: dontKnow[key],
  }));
  const stageLabel =
    stage === MULTI5_COMMON_STAGE || stage === MULTI5_STAGE_G7 || stage === MULTI5_STAGE_G10
      ? stage
      : (MULTI5_STAGES as readonly string[]).includes(stage ?? "")
        ? (stage as Multi5Stage)
        : "初中";
  const used = !!times && timeCount > 0;
  return {
    dims, overall, carefulIndex, perDim, stage: stageLabel,
    timeFactorUsed: used,
    avgSecPerQ: used ? Math.round((timeSum / timeCount) * 10) / 10 : undefined,
  };
}

/** 兼容旧调用：默认初中版计分。 */
export function scoreMulti5(answers: number[]): Multi5Result {
  return scoreMulti5For("初中", answers);
}

/* ---------------- 报告文案 ---------------- */

export const MULTI5_THEORY_NOTE =
  "本测评借鉴卡特尔（Cattell）流体智力与晶体智力理论编制：演绎推理、数字计算、空间定向偏向流体智力（面对新问题的加工能力），词义理解、细节感知偏向晶体智力（知识经验的积累与运用）。结果反映当前学业相关认知能力的表现水平，供学习规划参考。";

function bandOf(score: number): Multi5Band {
  if (score >= 80) return "优秀";
  if (score >= 60) return "良好";
  if (score >= 40) return "中等";
  return "待提升";
}

/** 每维固定文案（特征 / 学习建议 / 职业建议 / 成长建议）。 */
const DIM_COPY: Record<
  Multi5Key,
  { feature: string; studyAdvice: string[]; careerAdvice: string[]; growthAdvice: string[] }
> = {
  reasoning: {
    feature:
      "演绎推理是从已知条件出发、按逻辑规则推出结论的能力，是数学证明、科学探究和阅读理解中「讲道理」的底层引擎。",
    studyAdvice: [
      "数学：做几何证明和应用题时，把每一步「为什么成立」写在旁边，养成完整推理链的习惯",
      "物理/化学：遇到实验结论题，先说条件、再说依据、最后说结论，练习三段式表达",
      "语文/英语：阅读理解的推断题，先回原文找证据句，再判断哪个选项「一定能推出」",
    ],
    careerAdvice: [
      "推理能力突出者适合需要严密逻辑的方向：数学、计算机科学、法律、工程、科研",
      "日常可多接触编程、数独、逻辑谜题和辩论，把推理兴趣转化为可迁移的专长",
      "该能力是多数理工科与规则型职业（审计、司法、系统分析）的共同基础",
    ],
    growthAdvice: [
      "每周做 2-3 道数列/逻辑推理题，做完讲一遍自己的推理过程",
      "下棋、玩策略类游戏时，养成「先想两步再落子」的习惯",
      "遇到结论先问「证据是什么、有没有反例」，训练批判性思维",
    ],
  },
  detail: {
    feature:
      "细节感知是快速准确地比对、辨异和校对的能力，决定审题是否看全条件、作业是否少出错别字和计算誊写错误。",
    studyAdvice: [
      "语文/英语：写完作业用「指读法」检查一遍错别字和拼写，重点关注形近字、易混词",
      "数学：审题时圈出数字和单位，誊写答案后再核对一遍原题，减少「看错了」的失分",
      "化学/生物：观察实验现象时按「颜色、状态、气味、变化前后」逐项记录，训练有序观察",
    ],
    careerAdvice: [
      "细节感知突出者适合对准确性要求高的方向：会计审计、编辑校对、医学检验、质量工程",
      "实验科学（化学、生物、医学）高度依赖细致的观察与记录能力",
      "可把「找不同、校对」类小游戏作为日常训练，保持细节敏锐度",
    ],
    growthAdvice: [
      "建立「错题本·粗心专栏」，把每次看错、抄错的题归类，找出自己最容易错的点",
      "做完练习强制留出 2 分钟检查时间，先查数字再查字词",
      "练习慢读题：每道题读两遍再动笔，第一遍了解大意、第二遍抓条件",
    ],
  },
  number: {
    feature:
      "数字计算是快速准确地进行口算、心算与数感估算的能力，是数学、物理、化学等理科学习的「基本功」和速度来源。",
    studyAdvice: [
      "数学：每天 5 分钟口算打卡（四则混合运算、分数小数互化），先把正确率做到 100% 再提速",
      "物理：公式计算前先估算数量级，算完用估算结果检验答案是否合理",
      "化学：方程式配平和质量计算多动手算，避免只会列式不会算结果",
    ],
    careerAdvice: [
      "数字计算突出者适合与数量打交道的方向：数学、金融、统计、工程、数据科学",
      "经济、会计、精算等职业以快速准确的数字处理为核心竞争力",
      "可参加口算、速算或数学竞赛类活动，把数感优势沉淀为学科特长",
    ],
    growthAdvice: [
      "生活里主动算账：购物找零、折扣换算、时间规划都先心算再核对",
      "错题中若是计算失误，单独标记并重算三遍，找出错在哪一步",
      "玩 24 点、数独等数字游戏，在兴趣中提升运算流畅度",
    ],
  },
  verbal: {
    feature:
      "词义理解是准确把握词语含义、近义辨析与语境用法的能力，是语文阅读、英语词汇和各学科审题的共同基础。",
    studyAdvice: [
      "语文：准备一个「词语辨析本」，把易混近义词（如幽静/安静）连同例句一起积累",
      "英语：背单词时同时记一个搭配和一句例句，在语境中掌握词义而非死记中文释义",
      "全科审题：遇到陌生术语先拆字猜义、再回上下文验证，减少因词义误解的失分",
    ],
    careerAdvice: [
      "词义理解突出者适合以语言为核心的方向：中文、外语、新闻、法律、教育",
      "翻译、编辑、文案等职业要求对词义的细微差别高度敏感",
      "广泛阅读是词义能力最好的长期投资，文学与科普并重",
    ],
    growthAdvice: [
      "每天精读一段课外文字，划出 3 个好词并口头造句",
      "遇到不认识的词先猜后查，把「猜对率」当成小游戏",
      "每周复述一篇文章的大意，练习用自己的话准确表达",
    ],
  },
  spatial: {
    feature:
      "空间定向是在头脑中对图形、方位和立体结构进行旋转、展开与转换的能力，是几何、地理读图和工程制图的底层能力。",
    studyAdvice: [
      "数学：立体几何题先动手画展开图和三视图，把脑中的想象落到纸面上验证",
      "地理：读图训练用「上北下南」先定向，再描述相对方位和路线",
      "物理：画受力分析图、光路图时注意方向与位置关系，图形准确是解题前提",
    ],
    careerAdvice: [
      "空间定向突出者适合与图形空间打交道的方向：建筑、工程、地理信息、医学影像、设计",
      "机械制图、飞行员、外科医生等职业对空间想象要求极高",
      "积木、模型、魔方、制图软件都是低成本高回报的空间训练",
    ],
    growthAdvice: [
      "玩拼图、折纸、魔方时，先预测结果再动手验证，训练心理旋转",
      "看地图出行时自己规划路线，并在脑中「预演」一遍转向",
      "把课本里的平面图试着想成立体实物，再对照实物模型检查",
    ],
  },
};

/** 每维按档位的评估结果描述。 */
const DIM_EVAL: Record<Multi5Key, Record<Multi5Band, string[]>> = {
  reasoning: {
    优秀: [
      "面对陌生的规律和逻辑问题，能迅速抓住条件之间的因果关系",
      "数列推理与三段论类题目正确率很高，推理链完整、很少跳步",
      "具备把生活情境抽象成逻辑命题并得出结论的能力",
      "推理能力已超出同龄人平均水平，是理科学习的显著优势",
    ],
    良好: [
      "多数推理题能稳定做对，条件清晰时推理顺畅",
      "面对多步推理偶有跳步或中途丢失条件的情况",
      "对「一定能推出」和「可能推出」的区分基本清楚",
    ],
    中等: [
      "简单规律能发现，但条件一多就容易顾此失彼",
      "做推断时常凭感觉下结论，缺少一步步验证的习惯",
      "需要把推理过程写出来才能保持正确率",
    ],
    待提升: [
      "对规律和因果关系的捕捉目前比较吃力，常靠猜测作答",
      "面对逻辑题容易放弃中间步骤，直接选「看着像」的选项",
      "建议从最基础的一步推理练起，先求对、再求快",
    ],
  },
  detail: {
    优秀: [
      "形近字、易混数字和拼写差异的辨别又快又准",
      "在长串信息比对中几乎不出错，校对能力很强",
      "审题时能注意到别人容易忽略的小条件和小差别",
      "细心程度是同龄人中的佼佼者，作业和卷面极少低级失误",
    ],
    良好: [
      "大多数比对题能准确完成，偶有个别漏看",
      "注意力集中时出错很少，疲劳时正确率略有下降",
      "对常见易混点（的/地/得、形近字）掌握较好",
    ],
    中等: [
      "简单比对新不显眼时能做对，信息变长后错误增多",
      "形近字和数字誊写错误时有发生",
      "缺少做完后回头检查的习惯",
    ],
    待提升: [
      "长串信息比对错误较多，容易漏看、看错关键细节",
      "错别字和誊写错误可能是当前主要的非智力失分点",
      "需要建立固定的检查流程来兜底",
    ],
  },
  number: {
    优秀: [
      "口算、心算又快又准，四则混合运算几乎零失误",
      "对数量关系有良好的直觉，估算合理、检验意识强",
      "分数、小数、折扣等换算熟练，理科计算不吃亏",
      "计算能力是当前学习的显著加速器",
    ],
    良好: [
      "常规计算正确率较高，速度也不错",
      "多步计算偶尔在中间步骤出错",
      "面对大数或分数混合运算时需要草稿辅助",
    ],
    中等: [
      "基本运算掌握尚可，但速度和稳定性有波动",
      "遇到多步计算容易抄错或算错中间结果",
      "估算和验算的习惯尚未养成",
    ],
    待提升: [
      "基础口算正确率偏低，是理科学习的主要瓶颈之一",
      "对数量关系的直觉较弱，算完难以判断答案是否合理",
      "需要从每日短时口算训练开始，先把正确率补起来",
    ],
  },
  verbal: {
    优秀: [
      "对词义的理解准确细腻，近义词辨析几乎不失分",
      "成语和词语的感情色彩、使用语境把握到位",
      "词汇积累厚实，为阅读理解和写作提供了坚实底座",
      "语言类学科学习明显省力",
    ],
    良好: [
      "常见词语理解准确，近义词辨析基本可靠",
      "遇到生僻成语时偶有误判，但能结合语境修正",
      "词汇量能支撑日常阅读和表达",
    ],
    中等: [
      "常见词理解尚可，近义词的细微差别容易混淆",
      "成语含义时有张冠李戴，需要加强积累",
      "词义不清偶尔会拖慢审题和阅读速度",
    ],
    待提升: [
      "词汇积累偏薄，词义判断常靠印象",
      "近义词和成语辨析是当前明显的失分点",
      "建议以每日小剂量积累配合语境造句稳步补课",
    ],
  },
  spatial: {
    优秀: [
      "心理旋转、展开折叠和方位判断准确迅速",
      "能在脑中稳定地操作立体图形，空间想象清晰",
      "读图、识方位类问题几乎不费力",
      "空间能力是几何与地理学习的显著优势",
    ],
    良好: [
      "常见旋转与折叠问题能正确想象，偶尔需要动手验证",
      "方位判断可靠，镜像类问题基本掌握",
      "面对复杂立体结构时需要画图辅助",
    ],
    中等: [
      "简单旋转能想象，复杂折叠和镜像判断容易出错",
      "对三维结构的理解依赖实物或图示",
      "空间题正确率不够稳定",
    ],
    待提升: [
      "心理旋转和方位转换目前比较困难",
      "立体图形的想象容易「转不动」，需要大量实物参照",
      "建议从积木、折纸等动手活动起步，逐步建立空间表象",
    ],
  },
};

/** 依据计分结果生成完整报告文案。 */
export function buildMulti5Report(result: Multi5Result): Multi5Report {
  const topKey = [...MULTI5_DIM_ORDER].sort(
    (a, b) => result.dims[b] - result.dims[a] || MULTI5_DIM_ORDER.indexOf(a) - MULTI5_DIM_ORDER.indexOf(b),
  )[0];
  const dims: Multi5DimReport[] = MULTI5_DIM_ORDER.map((key) => {
    const score = result.dims[key];
    const band = bandOf(score);
    const copy = DIM_COPY[key];
    return {
      key,
      label: MULTI5_DIM_LABEL[key],
      score,
      band,
      feature: copy.feature,
      evalPoints: DIM_EVAL[key][band],
      studyAdvice: copy.studyAdvice,
      careerAdvice: copy.careerAdvice,
      growthAdvice: copy.growthAdvice,
    };
  });
  return {
    overall: result.overall,
    carefulIndex: result.carefulIndex,
    topKey,
    theoryNote: MULTI5_THEORY_NOTE,
    dims,
  };
}
