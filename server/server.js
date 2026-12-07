
const express = require("express");
const path = require("path");
const dotenv = require("dotenv");
const OpenAI = require("openai");

dotenv.config({
  path: path.join(__dirname, ".env")
});

const app = express();
const PORT = 3000;

app.disable("x-powered-by");

// 接收前端傳來的 JSON
app.use(express.json({
  limit: "3mb"
}));

// 前端檔案所在位置
const root = path.join(__dirname, "..");

app.use("/css", express.static(
  path.join(root, "css")
));

app.use("/js", express.static(
  path.join(root, "js")
));

app.use("/html", express.static(
  path.join(root, "html")
));

// 首頁
app.get("/", (req, res) => {
  res.redirect("/html/index.html");
});

// 原本的後端測試
app.get("/api/test", (req, res) => {
  res.json({
    success: true,
    message: "照見後端伺服器運作正常！"
  });
});

// 初始化 OpenAI 客戶端
const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || "not-configured"
});

// AI 影像分析 API
app.post("/api/analyze", async (req, res) => {
  try {
    if (!process.env.OPENAI_API_KEY) {
      return res.status(503).json({
        error: "尚未設定 AI API 金鑰"
      });
    }

    const { image } = req.body;

    // 確認是 JPEG Base64 圖片
    if (
      typeof image !== "string" ||
      !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image) ||
      image.length > 2500000
    ) {
      return res.status(400).json({
        error: "照片格式不正確或檔案太大"
      });
    }

    // 呼叫 AI 影像理解模型
    const response = await client.responses.create({
      model: "gpt-4.1-mini",
      store: false,
      max_output_tokens: 800,

      instructions: `
你是「照見」的 AI 影像觀察輔助系統。

請使用繁體中文回答。

請客觀觀察使用者提供的照片，
只描述影像中清楚可見的特徵。

重要規則：
1. 不診斷任何疾病。
2. 不推測人物的健康狀態。
3. 不評論外貌美醜或吸引力。
4. 不評估臉部是否符合任何理想比例。
5. 可以描述光線、顏色、清晰度及
   明顯可見的局部表面特徵。
6. 不確定的資訊必須明確說明。
7. 不將陰影或攝影機色差當成皮膚問題。
8. 不提供用藥、處方或治療建議。
9. 不捏造衛教資料來源。
10. 不要聲稱照片能證明疾病或病因。

請依照以下格式輸出：

【影像觀察】
客觀描述照片中清楚可見的影像特徵。

【影像限制】
說明光線、角度、畫質等限制。

【一般衛教資訊】
提供簡短、非診斷性的一般資訊。

【後續追蹤】
建議如何以一致的光線和角度記錄影像。
如有持續不適，提醒諮詢專業人員。
`,

      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: "請觀察這張照片，提供繁體中文報告。"
            },
            {
              type: "input_image",
              image_url: image,
              detail: "high"
            }
          ]
        }
      ]
    });

    res.json({
      success: true,
      result: response.output_text ||
        "AI 沒有回傳可顯示的內容"
    });

  } catch (error) {
    console.error(
      "AI 分析失敗：",
      error.status,
      error.message
    );

    if (error.status === 401) {
      return res.status(502).json({
        error: "API 金鑰無效，請檢查設定"
      });
    }

    if (error.status === 429) {
      return res.status(429).json({
        error: "API 額度或請求頻率受限"
      });
    }

    res.status(502).json({
      error: "AI 分析失敗，請檢查後端終端機"
    });
  }
});

// 啟動伺服器
app.listen(PORT, "127.0.0.1", () => {
  console.log("================================");
  console.log("照見");
  console.log(`網站：http://localhost:${PORT}`);
  console.log("================================");
});
