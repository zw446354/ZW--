
import { GoogleGenAI } from "@google/genai";

// 获取 API Key 的逻辑：优先 LocalStorage，其次环境变量
const getApiKey = (): string => {
  const localKey = localStorage.getItem('GEMINI_API_KEY');
  if (localKey && localKey.trim() !== '') {
    return localKey;
  }
  // 如果没有 LocalStorage，回退到 env (用于本地开发)
  // 注意：在 Vercel 等平台部署时，如果不配置环境变量，这里就是 undefined，
  // 从而强制用户必须在 UI 输入 Key。
  return process.env.API_KEY || '';
};

// 辅助函数：延迟等待
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// 增强版后处理：绿幕移除 + 边缘羽化 (Anti-aliasing) + 去溢色 (Despill)
const removeBackgroundPostProcess = (base64Data: string): Promise<string> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve(base64Data); return; }

      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;
      const w = canvas.width;
      const h = canvas.height;

      // 1. 生成 Alpha Mask (基于绿色色度键)
      // 使用 Uint8Array 存储 Alpha 通道，方便后续做卷积模糊
      const alphaChannel = new Uint8Array(w * h);
      
      for (let i = 0; i < w * h; i++) {
        const r = data[i * 4];
        const g = data[i * 4 + 1];
        const b = data[i * 4 + 2];
        
        // 绿幕判定逻辑：绿色分量显著高于红蓝
        const isGreen = g > 90 && g > r + 20 && g > b + 20;
        
        if (isGreen) {
            alphaChannel[i] = 0; // 透明
        } else {
            alphaChannel[i] = 255; // 不透明
        }
      }

      // 2. 边缘羽化 (Feathering) - 对 Alpha 通道进行 3x3 均值模糊
      const smoothedAlpha = new Uint8Array(w * h);
      
      for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
              const idx = y * w + x;
              let sum = 0;
              let count = 0;

              // 3x3 Kernel loop
              for (let ky = -1; ky <= 1; ky++) {
                  for (let kx = -1; kx <= 1; kx++) {
                      const ny = y + ky;
                      const nx = x + kx;
                      if (ny >= 0 && ny < h && nx >= 0 && nx < w) {
                          sum += alphaChannel[ny * w + nx];
                          count++;
                      }
                  }
              }
              smoothedAlpha[idx] = Math.floor(sum / count);
          }
      }

      // 3. 应用 Mask 并执行 Despill (去溢色)
      for (let i = 0; i < w * h; i++) {
          const base = i * 4;
          const alpha = smoothedAlpha[i];
          
          // 应用平滑后的 Alpha
          data[base + 3] = alpha;

          // 如果像素完全透明，跳过后续计算
          if (alpha < 10) continue;

          // Despill: 消除物体边缘残留的绿色光晕
          const r = data[base];
          const g = data[base + 1];
          const b = data[base + 2];

          if (g > r && g > b) {
              data[base + 1] = Math.max(r, b);
          }
      }

      ctx.putImageData(imageData, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(base64Data);
    img.src = base64Data;
  });
};

export const processImage = async (
  imageBuffer: string, 
  mode: 'cutout' | 'composite', 
  options: { 
    hd?: boolean; 
    prompt?: string; 
    bgImage?: string; 
    subjectHint?: string;
    maskImage?: string; 
  }
): Promise<string> => {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error("API_KEY_MISSING");
  }

  const ai = new GoogleGenAI({ apiKey });
  
  const parts: any[] = [
    {
      inlineData: {
        data: imageBuffer.split(',')[1],
        mimeType: 'image/png', 
      },
    }
  ];

  if (options.maskImage && mode === 'cutout') {
    parts.push({
      inlineData: {
        data: options.maskImage.split(',')[1],
        mimeType: 'image/png',
      }
    });
  }

  if (options.bgImage && mode === 'composite') {
    parts.push({
      inlineData: {
        data: options.bgImage.split(',')[1],
        mimeType: 'image/png',
      }
    });
  }

  let instruction = "";
  
  if (mode === 'cutout') {
    const isAutoMode = !options.maskImage;
    instruction = `SYSTEM COMMAND: CHROMA_KEY_MATTING_V4
INPUT: Image 1 (Source)${isAutoMode ? '' : ', Image 2 (User Hint Mask)'}.
TASK:
1. ${isAutoMode ? 'AUTOMATICALLY DETECT and extract the MAIN SUBJECT/PRODUCT in the image.' : 'Extract the object defined by the mask hint.'}
2. If multiple objects exist, focus on the most prominent foreground element.
3. Remove all background elements.
4. PLACE THE SUBJECT ON A PURE CHROMA KEY GREEN BACKGROUND (Hex: #00FF00).
   - Background must be solid #00FF00 (R=0, G=255, B=0).
   - Maintain precise edges.
OUTPUT: A PNG image with the subject on a #00FF00 background.`;
  } else {
    instruction = `Composite the subject into the following environment: ${options.bgImage ? 'the second image' : options.prompt}. 
    Ensure realistic lighting, shadows, and color matching.`;
  }

  // === 智能重试逻辑 ===
  // 针对 429 错误进行自动重试，增强免费 Key 的稳定性
  const maxRetries = 3;
  let lastError: any;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
        const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash-image',
            contents: { parts: [...parts, { text: instruction }] },
        });

        for (const part of response.candidates?.[0]?.content?.parts || []) {
            if (part.inlineData) {
            const rawBase64 = `data:image/png;base64,${part.inlineData.data}`;
            if (mode === 'cutout') {
                return await removeBackgroundPostProcess(rawBase64);
            }
            return rawBase64;
            }
        }
        throw new Error("AI did not return an image. Please try again.");

    } catch (error: any) {
        lastError = error;
        const msg = error.message || String(error);
        
        // 检查是否是配额不足 (429)
        const isQuotaExceeded = msg.includes("429") || msg.includes("quota") || msg.includes("RESOURCE_EXHAUSTED");
        
        if (isQuotaExceeded && attempt < maxRetries - 1) {
            // 如果是 429 且还有重试机会，等待一段时间后重试
            // 第一次等 5秒，第二次等 10秒
            const waitTime = (attempt + 1) * 5000; 
            console.warn(`Quota exceeded (429). Retrying in ${waitTime/1000}s... (Attempt ${attempt + 1}/${maxRetries})`);
            await sleep(waitTime);
            continue;
        }

        // 如果不是 429 或者次数用尽，直接抛出异常
        throw error;
    }
  }
  
  throw lastError;
};
