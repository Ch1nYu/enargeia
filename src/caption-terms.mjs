// Additional zh-TW ML, statistics and numerical computing compounds (MIT).
export const ML_TERMS = [
  "貝葉斯推論", "貝氏推論", "先驗分布", "先驗分佈", "後驗機率", "後驗分布", "後驗分佈", "最大後驗估計",
  "最大概似估計", "最大似然估計", "概似函數", "概似比", "條件機率", "聯合機率", "邊際機率", "隨機變數",
  "信賴區間", "信賴水準", "虛無假設", "型一錯誤", "型二錯誤", "自由度", "變異數", "共變異數", "共變異數矩陣",
  "常態分布", "常態分佈", "高斯混合模型", "動差生成函數", "抽樣分布", "抽樣分佈", "重抽樣", "蒙地卡羅法",
  "均方誤差", "均方根誤差", "平均絕對誤差", "混淆矩陣", "真陽性率", "偽陽性率", "偽陰性率", "類別不平衡",
  "線性迴歸", "羅吉斯迴歸", "邏輯斯迴歸", "嶺迴歸", "過度擬合", "過擬合", "欠擬合", "正則化", "交叉驗證",
  "分層抽樣", "資料洩漏", "資料增強", "標準化", "歸一化", "主成分分析", "奇異值分解", "維度災難", "支持向量機", "支援向量機",
  "隨機梯度下降", "梯度消失", "梯度爆炸", "梯度裁剪", "梯度累積", "權重衰減", "學習率排程", "小批次", "早停法",
  "激活函數", "活化函數", "卷積核", "卷積神經網路", "殘差連接", "批次正規化", "層正規化", "循環神經網路", "門控循環單元",
  "長短期記憶", "多頭注意力", "遮罩自注意力", "位置編碼", "旋轉位置編碼", "因果遮罩", "注意力遮罩", "大型語言模型",
  "嵌入向量", "詞嵌入", "向量嵌入", "次詞切分", "位元組對編碼", "上下文窗口", "上下文視窗", "自迴歸", "教師強制",
  "對比學習", "遷移學習", "強化學習", "監督式學習", "非監督式學習", "自監督學習", "檢索增強生成", "低秩適應",
  "數值穩定性", "浮點下溢", "浮點上溢", "混合精度", "推論延遲", "吞吐量", "峰值記憶體", "巨集平均", "微平均",
  "交叉熵損失", "相對熵", "資訊熵", "互資訊", "困惑度", "餘弦相似度", "歐氏距離", "馬可夫鏈", "馬可夫決策過程",
];

// Unfamiliar Latin names need an adjacent Han suffix. Only known names may
// have a space, since whitespace can also mark the end of a phrase.
const TECH_NAMES = /(?:log[- ]?softmax|softmax|argmax|sigmoid|GELU|ReLU|SwiGLU|Transformer|BERT|GPT(?:-[\w]+)?|LoRA|QLoRA|PCA|SVD|CUDA|GPU|CPU|TPU|KV|KL|JS|ROC|PR|AUC|F1|L[12]|AdamW|Adam|SGD|RMSProp)/u;
const TECH_SUFFIX = /(?:活化函數|激活函數|函數|運算|正規化|正則化|散度|曲線|分數|損失|模型|編碼器|解碼器|層|架構|訓練|推論|加速|快取|分解|降維|最佳化器|優化器|演算法|詞元)/u;
const MIXED_TERM = new RegExp(`(?<![A-Za-z0-9_])(?:${TECH_NAMES.source}[ \\t]*|[A-Za-z][A-Za-z0-9_+-]{2,})${TECH_SUFFIX.source}`, "giu");
const QUANTITY = /(?<![A-Za-z0-9_.])[+−-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?[ \t]*(?:個(?:百分點|參數|詞元)|百分點|微秒|毫秒|奈秒|分鐘|小時|位元組|位元|像素|兆赫|公分|公里|公尺|參數|詞元|格|％|%|°[CF]|KiB|MiB|GiB|TiB|[KMGT]B|ns|µs|μs|ms|Hz|kHz|MHz|GHz|fps|TFLOPS|GFLOPS|tokens\/s|MB\/s|GB\/s|s|B)(?![A-Za-z0-9_/])/gu;

export function domainSpans(text) {
  return [MIXED_TERM, QUANTITY].flatMap((pattern) =>
    Array.from(text.matchAll(pattern), (match) => [match.index, match.index + match[0].length]));
}
