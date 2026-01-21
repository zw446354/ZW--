
import React, { useState, useRef, useEffect } from 'react';
import { EditorMode, ProcessingResult, BG_PRESETS, AppTab, OutputResolution, Language } from './types';
import { processImage } from './services/geminiService';
import { UploadIcon, CheckIcon, DownloadIcon, WandIcon, BrushIcon, EraserIcon, TrashIcon, TableSplitIcon, FolderIcon, SunIcon, MoonIcon, LanguageIcon, SettingsIcon, KeyIcon, PaletteIcon, ShadowIcon, RatioIcon, ArrowLeftIcon, ChartIcon } from './components/Icons';
import { BatchProcessor } from './components/BatchProcessor';
import { ExcelProcessor } from './components/ExcelProcessor';
import { DashboardViewer } from './components/DashboardViewer';
import { TRANSLATIONS } from './locales';

// New Type for Aspect Ratio
type CanvasRatio = 'original' | '1:1' | '3:4' | '4:3' | '9:16';

// Helper to parse messy error messages from SDK
const getFriendlyErrorMessage = (error: any, lang: Language): string => {
    let msg = error.message || String(error);
    
    // 1. Remove "Error: " prefix if present
    if (msg.startsWith("Error: ")) {
        msg = msg.substring(7);
    }

    // 2. Try to parse JSON inside the string (Google GenAI SDK often throws Error: JSON_STRING)
    try {
        const jsonStart = msg.indexOf('{');
        const jsonEnd = msg.lastIndexOf('}');
        if (jsonStart !== -1 && jsonEnd !== -1) {
            const jsonStr = msg.substring(jsonStart, jsonEnd + 1);
            const parsed = JSON.parse(jsonStr);
            if (parsed.error && parsed.error.message) {
                msg = parsed.error.message;
            }
        }
    } catch (e) {
        // ignore parsing errors, use original string
    }

    // 3. Handle specific codes/keywords
    if (msg.includes("429") || msg.includes("quota") || msg.includes("RESOURCE_EXHAUSTED")) {
        return lang === 'zh' 
            ? "API 调用配额已用尽 (429 Quota Exceeded)。\n请休息片刻再试，或检查您的 Google API Key 账单状态。" 
            : "API Quota Exceeded (429).\nPlease try again later or check your Google API Key billing status.";
    }
    
    return msg;
}

const App: React.FC = () => {
  const [isDark, setIsDark] = useState(false); // Default to Light Mode
  const [lang, setLang] = useState<Language>('zh');
  // CHANGED: Default tab is now EXCEL
  const [activeTab, setActiveTab] = useState<AppTab>(AppTab.EXCEL);
  const [mode, setMode] = useState<EditorMode>(EditorMode.IDLE);
  const [rawImage, setRawImage] = useState<string | null>(null);
  const [result, setResult] = useState<ProcessingResult | null>(null);
  const [subjectHint, setSubjectHint] = useState("");
  
  // E-commerce Edit State
  const [isCentered, setIsCentered] = useState(false);
  const [bgColor, setBgColor] = useState<string | null>(null); // null = transparent
  const [enableShadow, setEnableShadow] = useState(false);
  const [canvasRatio, setCanvasRatio] = useState<CanvasRatio>('original');
  const [targetRes, setTargetRes] = useState<OutputResolution>('original');
  
  const [isDragging, setIsDragging] = useState(false);
  
  // Key Management State
  const [showSettings, setShowSettings] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [hasKeyConfigured, setHasKeyConfigured] = useState(false);

  // 笔刷相关状态
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [brushSize, setBrushSize] = useState(40);
  const [isEraser, setIsEraser] = useState(false);
  const [imgSize, setImgSize] = useState<{w: number, h: number} | null>(null);

  const t = TRANSLATIONS[lang];
  const isEn = lang === 'en';
  // Utility for font classes: Bold/Mono/Upper for EN, Normal/Sans for ZH
  const txtClass = (base: string = '') => isEn ? `${base} font-bold font-mono uppercase tracking-wider` : `${base} font-normal`;

  // Init Theme and Key Check
  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    
    // Check local storage for key
    const localKey = localStorage.getItem('GEMINI_API_KEY');
    if (localKey) {
        setApiKey(localKey);
        setHasKeyConfigured(true);
    } else if (process.env.API_KEY) {
        // Fallback to env var if exists (local dev)
        setHasKeyConfigured(true);
    }
  }, [isDark]);

  const saveApiKey = () => {
      localStorage.setItem('GEMINI_API_KEY', apiKey.trim());
      setHasKeyConfigured(!!apiKey.trim());
      setShowSettings(false);
  };

  const handleInitialUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      const img = new Image();
      img.onload = () => {
        setImgSize({ w: img.width, h: img.height });
        setRawImage(base64);
        setResult(null);
        setMode(EditorMode.PREPARING);
        // Reset e-commerce edits
        setBgColor(null);
        setEnableShadow(false);
        setCanvasRatio('original');
      };
      img.src = base64;
    };
    reader.readAsDataURL(file);
  };

  // 笔刷逻辑 (保持不变)
  const getPointerPos = (e: React.MouseEvent | React.TouchEvent) => {
    if (!canvasRef.current) return { x: 0, y: 0 };
    const rect = canvasRef.current.getBoundingClientRect();
    const clientX = 'touches' in e ? (e as any).touches[0].clientX : (e as any).clientX;
    const clientY = 'touches' in e ? (e as any).touches[0].clientY : (e as any).clientY;
    
    const scaleX = canvasRef.current.width / rect.width;
    const scaleY = canvasRef.current.height / rect.height;
    
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  };

  const startDrawing = (e: React.MouseEvent | React.TouchEvent) => {
    setIsDrawing(true);
    const { x, y } = getPointerPos(e);
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize;
    ctx.strokeStyle = isEraser ? 'rgba(0,0,0,1)' : 'rgba(0, 255, 255, 0.5)';
    ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
    draw(e);
  };

  const draw = (e: React.MouseEvent | React.TouchEvent) => {
    if (!isDrawing || !canvasRef.current) return;
    e.preventDefault(); 
    const { x, y } = getPointerPos(e);
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDrawing = () => {
    setIsDrawing(false);
    const ctx = canvasRef.current?.getContext('2d');
    ctx?.closePath();
  };

  const clearMask = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current) return;
    ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
  };

  const generateMaskImage = (): string => {
    if (!canvasRef.current || !imgSize) return "";
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = imgSize.w;
    tempCanvas.height = imgSize.h;
    const tCtx = tempCanvas.getContext('2d');
    if (!tCtx) return "";

    tCtx.fillStyle = '#000000';
    tCtx.fillRect(0, 0, imgSize.w, imgSize.h);
    tCtx.drawImage(canvasRef.current, 0, 0, imgSize.w, imgSize.h);
    
    const imageData = tCtx.getImageData(0, 0, imgSize.w, imgSize.h);
    const data = imageData.data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i+1] > 20 || data[i+3] > 10) { 
         data[i] = 255; 
         data[i+1] = 255; 
         data[i+2] = 255; 
         data[i+3] = 255;
      } else {
         data[i] = 0;
         data[i+1] = 0;
         data[i+2] = 0;
         data[i+3] = 255;
      }
    }
    tCtx.putImageData(imageData, 0, 0);
    return tempCanvas.toDataURL('image/png');
  };

  const executeCutout = async () => {
    if (!rawImage) return;
    setMode(EditorMode.PROCESSING);
    try {
      const maskBase64 = generateMaskImage();
      const processed = await processImage(rawImage, 'cutout', { 
        subjectHint,
        maskImage: maskBase64
      });
      setResult({ originalUrl: rawImage, processedUrl: processed, history: [processed] });
      setMode(EditorMode.PREVIEW);
    } catch (err: any) {
      setMode(EditorMode.PREPARING); // Ensure we stay in PREPARING so user can retry
      console.error(err);
      
      const friendlyMsg = getFriendlyErrorMessage(err, lang);
      
      if (friendlyMsg === "API_KEY_MISSING") {
          alert(t.settings.key_missing_msg);
          setShowSettings(true);
      } else {
          // Display the parsed friendly message
          alert(`${lang === 'zh' ? '处理失败' : 'Error'}: ${friendlyMsg}`);
      }
    }
  };

  // Enhanced Download Logic with Canvas Compositing
  const downloadResult = async () => {
    if (!result) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = result.processedUrl;
    await new Promise(resolve => img.onload = resolve);

    let srcWidth = img.width;
    let srcHeight = img.height;
    let finalWidth = srcWidth;
    let finalHeight = srcHeight;
    let drawX = 0;
    let drawY = 0;

    // 1. Calculate Canvas Size based on Aspect Ratio
    if (canvasRatio !== 'original') {
        const [rw, rh] = canvasRatio.split(':').map(Number);
        const maxDim = Math.max(srcWidth, srcHeight);
        
        if (canvasRatio === '1:1') {
            finalWidth = maxDim * 1.2; // Add 20% breathing room
            finalHeight = maxDim * 1.2;
        } else {
            // For other ratios, fit the image inside
            const ratioVal = rw / rh;
            if (ratioVal > 1) { // Wide
                 finalWidth = maxDim * 1.2;
                 finalHeight = finalWidth / ratioVal;
                 if (finalHeight < srcHeight) { // Adjust if height clipped
                     finalHeight = srcHeight * 1.2;
                     finalWidth = finalHeight * ratioVal;
                 }
            } else { // Tall
                 finalHeight = maxDim * 1.2;
                 finalWidth = finalHeight * ratioVal;
                 if (finalWidth < srcWidth) {
                     finalWidth = srcWidth * 1.2;
                     finalHeight = finalWidth / ratioVal;
                 }
            }
        }
        // Center the image
        drawX = (finalWidth - srcWidth) / 2;
        drawY = (finalHeight - srcHeight) / 2;
    }

    // 2. Handle Resolution Scaling
    let targetLongEdge = 0;
    if (targetRes === '1080p') targetLongEdge = 1920;
    else if (targetRes === '2k') targetLongEdge = 2560;
    else if (targetRes === '4k') targetLongEdge = 3840;

    if (targetLongEdge > 0) {
       const currentLongEdge = Math.max(finalWidth, finalHeight);
       const scale = targetLongEdge / currentLongEdge;
       finalWidth = Math.round(finalWidth * scale);
       finalHeight = Math.round(finalHeight * scale);
       drawX = Math.round(drawX * scale);
       drawY = Math.round(drawY * scale);
       srcWidth = Math.round(srcWidth * scale);
       srcHeight = Math.round(srcHeight * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = finalWidth;
    canvas.height = finalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // 3. Draw Background
    if (bgColor) {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, finalWidth, finalHeight);
    } else {
        // Transparent - do nothing (canvas is transparent by default)
    }

    // 4. Draw Shadow
    if (enableShadow) {
        ctx.shadowColor = "rgba(0, 0, 0, 0.4)";
        ctx.shadowBlur = Math.min(finalWidth, finalHeight) * 0.05; // Relative shadow size
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = Math.min(finalWidth, finalHeight) * 0.02;
    }

    // 5. Draw Image
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, drawX, drawY, srcWidth, srcHeight);

    const link = document.createElement('a');
    // If background is transparent, use PNG, else JPG is fine usually, but let's stick to PNG for quality
    link.href = canvas.toDataURL('image/png');
    link.download = `SNAP_AI_${canvasRatio}_${targetRes}_${Date.now()}.png`;
    link.click();
  };

  useEffect(() => {
    if (mode === EditorMode.PREPARING && containerRef.current && canvasRef.current && imgSize) {
      canvasRef.current.width = imgSize.w;
      canvasRef.current.height = imgSize.h;
      clearMask();
    }
  }, [mode, imgSize]);

  // CSS for preview container aspect ratio
  const getAspectRatioStyle = () => {
      if (canvasRatio === 'original') return {};
      const [w, h] = canvasRatio.split(':').map(Number);
      return { aspectRatio: `${w}/${h}` };
  };

  return (
    <div className="h-full flex flex-col font-sans transition-colors duration-300">
      {/* 1. Header - Scaled for PC (h-16 on lg) */}
      <nav className="shrink-0 h-14 lg:h-16 flex items-center px-4 lg:px-6 justify-between z-50 glass-panel border-b border-zinc-200/60 dark:border-zinc-700/50">
        <div className="flex items-center gap-4 lg:gap-8 flex-1 min-w-0">
          <div className="flex items-center gap-2 cursor-pointer group shrink-0" onClick={() => {setMode(EditorMode.IDLE); setRawImage(null); setResult(null);}}>
            <div className="w-8 h-8 lg:w-9 lg:h-9 bg-cyan-500/10 border border-cyan-500/20 rounded-md flex items-center justify-center text-cyan-600 dark:text-cyan-400 group-hover:scale-105 transition-transform"><WandIcon /></div>
            <span className={`hidden sm:inline ${txtClass('text-sm lg:text-base')} text-zinc-800 dark:text-zinc-100`}>{t.nav.app_title}<span className="text-cyan-600 dark:text-cyan-500">{t.nav.title_pro}</span></span>
          </div>
          <div className="h-4 lg:h-5 w-px bg-zinc-300 dark:bg-zinc-700 hidden sm:block shrink-0"></div>
          
          <div className="flex gap-1 p-1 bg-zinc-100/50 dark:bg-zinc-800/50 rounded-lg border border-zinc-200 dark:border-white/5 overflow-x-auto no-scrollbar max-w-full">
             {[
               { id: AppTab.STUDIO, label: t.nav.studio, icon: <WandIcon /> },
               { id: AppTab.BATCH, label: t.nav.batch, icon: <FolderIcon /> },
               { id: AppTab.EXCEL, label: t.nav.excel, icon: <TableSplitIcon /> },
               { id: AppTab.DASHBOARD, label: t.nav.dashboard, icon: <ChartIcon /> }
             ].map(tab => (
               <button 
                 key={tab.id}
                 onClick={() => setActiveTab(tab.id)} 
                 className={`px-3 py-1.5 lg:px-4 lg:py-2 text-[12px] lg:text-sm rounded-md transition-all flex items-center justify-center gap-2 whitespace-nowrap min-w-fit ${txtClass()}
                   ${activeTab === tab.id 
                     ? 'bg-white dark:bg-zinc-700 text-cyan-600 dark:text-cyan-400 shadow-sm border border-zinc-200/50 dark:border-white/5 font-medium' 
                     : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-200/50 dark:hover:bg-zinc-700/50 border border-transparent'}`}
               >
                 {tab.icon} <span className="hidden sm:inline">{tab.label}</span>
               </button>
             ))}
          </div>
        </div>
        
        <div className="flex items-center gap-2 lg:gap-6 text-xs lg:text-sm text-zinc-500 shrink-0 ml-2">
            <span className={`hidden md:flex items-center gap-1.5 ${isEn ? 'font-mono' : ''}`}><div className={`w-1.5 h-1.5 rounded-full ${hasKeyConfigured ? 'bg-emerald-500' : 'bg-red-500'} animate-pulse`}></div> {t.nav.ready}</span>
            <div className="h-4 w-px bg-zinc-300 dark:bg-zinc-700 hidden md:block"></div>
            
            <button 
              onClick={() => setShowSettings(true)}
              className={`flex items-center gap-1 px-2 py-1 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors ${hasKeyConfigured ? 'text-zinc-600 dark:text-zinc-400' : 'text-red-500 animate-bounce'} ${txtClass('text-[10px] lg:text-xs')}`}
              title={t.nav.set_key}
            >
               <KeyIcon /> <span className="hidden sm:inline">{hasKeyConfigured ? '' : t.nav.set_key}</span>
            </button>

            <button 
              onClick={() => setLang(l => l === 'zh' ? 'en' : 'zh')} 
              className={`flex items-center gap-1 px-2 py-1 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors text-zinc-600 dark:text-zinc-400 ${txtClass('text-[10px] lg:text-xs')}`}
              title="Switch Language"
            >
              <LanguageIcon /> <span className="hidden sm:inline">{isEn ? 'EN' : '中文'}</span>
            </button>

            <button 
              onClick={() => setIsDark(!isDark)} 
              className="p-2 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors text-zinc-600 dark:text-zinc-400"
              title="Toggle Theme"
            >
              {isDark ? <SunIcon /> : <MoonIcon />}
            </button>
        </div>
      </nav>

      {/* Settings Modal */}
      {showSettings && (
          <div className="fixed inset-0 z-[100] bg-black/40 backdrop-blur-sm flex items-center justify-center animate-in fade-in p-4">
             <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-xl shadow-2xl w-full max-w-md p-6 relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-cyan-500 to-indigo-500"></div>
                <div className="flex items-center gap-3 mb-4">
                    <div className="w-10 h-10 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-500 dark:text-zinc-400">
                        <KeyIcon />
                    </div>
                    <div>
                        <h2 className={`text-lg text-zinc-900 dark:text-white ${txtClass('font-bold')}`}>{t.settings.title}</h2>
                        <p className="text-xs text-zinc-500">{t.nav.studio}</p>
                    </div>
                </div>
                
                <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-4 leading-relaxed">
                    {t.settings.desc}
                </p>
                
                <div className="space-y-4">
                    <div>
                        <label className={`text-xs text-zinc-500 mb-1.5 block ${txtClass('font-bold')}`}>{t.settings.input_label}</label>
                        <input 
                           type="password" 
                           value={apiKey} 
                           onChange={e => setApiKey(e.target.value)}
                           placeholder="AIzaSy..." 
                           className="w-full bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-md px-3 py-2.5 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
                        />
                    </div>
                    
                    <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-cyan-600 dark:text-cyan-400 hover:underline">
                        {t.settings.get_key} &rarr;
                    </a>
                </div>

                <div className="flex gap-3 mt-8">
                    <button onClick={() => setShowSettings(false)} className={`flex-1 py-2.5 rounded-md border border-zinc-200 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-all text-sm ${txtClass()}`}>{t.settings.cancel}</button>
                    <button onClick={saveApiKey} className={`flex-1 py-2.5 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-black hover:opacity-90 transition-all text-sm ${txtClass('font-bold')}`}>{t.settings.save}</button>
                </div>
             </div>
          </div>
      )}

      {/* 2. Workspace - FIXED: Changed from overflow-y-auto to overflow-hidden on main container to fix layout expanding */}
      <main className="flex-1 flex flex-col overflow-hidden relative w-full bg-tech-grid">
        <div className="flex-1 overflow-hidden p-3 lg:p-4 bg-white/40 dark:bg-[#0c0c0c]/30 backdrop-blur-[2px]">
          {activeTab === AppTab.STUDIO ? (
            <div className="flex flex-col h-full gap-4 lg:gap-6 max-w-[1800px] mx-auto overflow-y-auto custom-scrollbar">
              {mode === EditorMode.IDLE ? (
                // Studio: Empty State (Hero)
                <div className="flex-1 flex flex-col items-center justify-center animate-in fade-in zoom-in-95 duration-500 min-h-[400px]">
                  <div className="text-center space-y-6 lg:space-y-8 mb-12">
                    <div className="inline-flex items-center justify-center p-3 lg:p-4 rounded-2xl bg-gradient-to-br from-cyan-500/10 to-indigo-500/10 border border-zinc-200 dark:border-white/10 mb-4 shadow-sm scale-125">
                        <div className="text-cyan-600 dark:text-cyan-400"><WandIcon /></div>
                    </div>
                    <h1 className={`text-4xl lg:text-7xl text-zinc-900 dark:text-white tracking-tighter ${isEn ? 'font-black' : 'font-normal'}`}>
                      {t.studio.hero_title_1}<span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-500 to-indigo-500">{t.studio.hero_title_2}</span>
                    </h1>
                    <p className={`text-zinc-500 max-w-md lg:max-w-lg mx-auto text-sm lg:text-base ${txtClass()}`}>
                      {t.studio.hero_desc}
                    </p>
                  </div>
                  
                  <label className="group relative flex flex-col items-center justify-center w-full max-w-xl h-48 lg:h-64 bg-white/80 dark:bg-zinc-800/80 rounded-xl border-2 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-cyan-500/50 hover:bg-white dark:hover:bg-zinc-800 transition-all cursor-pointer backdrop-blur-md shadow-sm hover:shadow-md">
                     <input type="file" className="hidden" onChange={handleInitialUpload} accept="image/png, image/jpeg, image/webp, image/bmp, image/tiff, image/gif, image/x-icon" />
                     <div className="w-12 h-12 lg:w-16 lg:h-16 bg-zinc-100 dark:bg-zinc-700/50 rounded-xl flex items-center justify-center text-zinc-400 mb-4 group-hover:scale-110 group-hover:text-cyan-500 transition-all shadow-sm"><UploadIcon /></div>
                     <span className={`text-sm lg:text-lg text-zinc-600 dark:text-zinc-200 ${txtClass('font-bold')}`}>{t.studio.upload_btn}</span>
                     <span className={`text-[12px] lg:text-sm text-zinc-400 mt-2 ${txtClass()}`}>{t.studio.supported_fmt}</span>
                  </label>
                </div>
              ) : (
                // Studio: Active Editor - Scaled Sidebars
                <div className="flex flex-col lg:flex-row h-full gap-4 lg:gap-6 animate-in fade-in">
                  
                  {/* Left: Toolbar / Properties (Wider on LG) */}
                  <div className="w-full lg:w-80 xl:w-96 shrink-0 flex flex-col gap-4 order-2 lg:order-1">
                     <div className="glass-panel p-4 lg:p-6 rounded-lg flex flex-col gap-4 lg:gap-5">
                        <div className="flex items-center justify-between border-b border-zinc-200 dark:border-white/5 pb-2">
                            <h3 className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 ${txtClass('font-bold')}`}>{t.studio.tool_config}</h3>
                            <button
                                onClick={() => {
                                    setMode(EditorMode.IDLE);
                                    setRawImage(null);
                                    setResult(null);
                                    setBgColor(null);
                                    setEnableShadow(false);
                                    setCanvasRatio('original');
                                }}
                                className="flex items-center gap-1 text-[10px] lg:text-xs text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors"
                                title={t.studio.reupload}
                            >
                                <ArrowLeftIcon />
                                <span>{t.studio.reupload}</span>
                            </button>
                        </div>
                        
                        {mode === EditorMode.PREPARING && (
                           <>
                             <div className="grid grid-cols-3 gap-2 lg:gap-3">
                                <button onClick={() => setIsEraser(false)} className={`h-10 lg:h-12 flex flex-col items-center justify-center rounded-md border transition-all ${!isEraser ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-600 dark:text-cyan-400' : 'bg-white dark:bg-zinc-800 border-zinc-200 dark:border-white/5 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-700'}`}><BrushIcon /><span className={`text-[10px] lg:text-xs mt-1 ${txtClass()}`}>{t.studio.draw}</span></button>
                                <button onClick={() => setIsEraser(true)} className={`h-10 lg:h-12 flex flex-col items-center justify-center rounded-md border transition-all ${isEraser ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-600 dark:text-indigo-400' : 'bg-white dark:bg-zinc-800 border-zinc-200 dark:border-white/5 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-700'}`}><EraserIcon /><span className={`text-[10px] lg:text-xs mt-1 ${txtClass()}`}>{t.studio.erase}</span></button>
                                <button onClick={clearMask} className={`h-10 lg:h-12 flex flex-col items-center justify-center rounded-md border border-zinc-200 dark:border-white/5 bg-white dark:bg-zinc-800 text-red-500 dark:text-red-400 hover:bg-red-500/10 hover:border-red-500/30 transition-all`}><TrashIcon /><span className={`text-[10px] lg:text-xs mt-1 ${txtClass()}`}>{t.studio.clear}</span></button>
                             </div>
                             <div className="space-y-2 lg:space-y-3">
                                <div className={`flex justify-between text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 ${txtClass()}`}><span>{t.studio.brush_size}</span><span>{brushSize}px</span></div>
                                <input type="range" min="10" max="100" value={brushSize} onChange={e => setBrushSize(Number(e.target.value))} className="w-full h-1 lg:h-2 bg-zinc-300 dark:bg-zinc-700 rounded-full appearance-none cursor-pointer accent-cyan-500"/>
                             </div>
                           </>
                        )}

                        {mode !== EditorMode.PREVIEW && (
                            <div className="space-y-2 lg:space-y-3 mt-2">
                                <label className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 ${txtClass()}`}>{t.studio.subject_hint}</label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-2 flex items-center pointer-events-none text-zinc-400"><CheckIcon /></div>
                                    <input 
                                    type="text" 
                                    value={subjectHint}
                                    onChange={e => setSubjectHint(e.target.value)}
                                    placeholder={t.studio.hint_placeholder}
                                    className={`w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-md pl-8 pr-2 py-2 lg:py-3 text-xs lg:text-sm text-zinc-800 dark:text-zinc-200 outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/20 transition-all placeholder:text-zinc-400 ${txtClass()}`}
                                    />
                                </div>
                            </div>
                        )}

                        {mode !== EditorMode.PREVIEW && (
                            <button 
                                onClick={executeCutout}
                                disabled={mode === EditorMode.PROCESSING}
                                className={`mt-2 w-full py-3 lg:py-4 bg-gradient-to-r from-cyan-600 to-indigo-600 text-white rounded-md text-sm lg:text-base shadow-lg shadow-cyan-500/20 dark:shadow-cyan-900/20 hover:scale-[1.02] active:scale-100 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 border border-transparent ${txtClass('font-bold')}`}
                            >
                                {mode === EditorMode.PROCESSING ? <div className="w-3 h-3 lg:w-4 lg:h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div> : <WandIcon />}
                                {mode === EditorMode.PROCESSING ? t.studio.process_processing : t.studio.process_btn}
                            </button>
                        )}

                        {/* E-commerce Background Editor (New) */}
                        {mode === EditorMode.PREVIEW && (
                            <div className="animate-in fade-in slide-in-from-left-2 space-y-5">
                                {/* Background Color */}
                                <div className="space-y-2">
                                    <div className="flex items-center gap-2 text-zinc-500 dark:text-zinc-400 mb-1">
                                        <PaletteIcon />
                                        <span className={`text-[12px] lg:text-sm ${txtClass('font-bold')}`}>背景颜色 (Background)</span>
                                    </div>
                                    <div className="grid grid-cols-5 gap-2">
                                        {/* Transparent */}
                                        <button onClick={() => setBgColor(null)} className={`aspect-square rounded-md border-2 canvas-checkered transition-all ${bgColor === null ? 'border-cyan-500 ring-2 ring-cyan-500/30' : 'border-zinc-200 dark:border-zinc-700'}`} title="Transparent"></button>
                                        {/* White */}
                                        <button onClick={() => setBgColor('#FFFFFF')} className={`aspect-square rounded-md border-2 bg-white transition-all ${bgColor === '#FFFFFF' ? 'border-cyan-500 ring-2 ring-cyan-500/30' : 'border-zinc-200 dark:border-transparent'}`} title="White"></button>
                                        {/* Black */}
                                        <button onClick={() => setBgColor('#000000')} className={`aspect-square rounded-md border-2 bg-black transition-all ${bgColor === '#000000' ? 'border-cyan-500 ring-2 ring-cyan-500/30' : 'border-zinc-700 dark:border-zinc-600'}`} title="Black"></button>
                                        {/* Light Gray */}
                                        <button onClick={() => setBgColor('#F4F4F5')} className={`aspect-square rounded-md border-2 bg-zinc-100 transition-all ${bgColor === '#F4F4F5' ? 'border-cyan-500 ring-2 ring-cyan-500/30' : 'border-zinc-200 dark:border-transparent'}`} title="Light Gray"></button>
                                        {/* Color Picker */}
                                        <div className="aspect-square rounded-md border-2 border-zinc-200 dark:border-zinc-700 relative overflow-hidden">
                                            <input type="color" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onChange={(e) => setBgColor(e.target.value)} />
                                            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-red-400 via-green-400 to-blue-400 opacity-50">
                                                <div className="w-3 h-3 bg-white rounded-full shadow-md"></div>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Shadow Toggle */}
                                <div className="space-y-2">
                                    <div className="flex items-center gap-2 text-zinc-500 dark:text-zinc-400 mb-1">
                                        <ShadowIcon />
                                        <span className={`text-[12px] lg:text-sm ${txtClass('font-bold')}`}>投影效果 (Shadow)</span>
                                    </div>
                                    <button 
                                        onClick={() => setEnableShadow(!enableShadow)}
                                        className={`w-full py-2 rounded-md border text-[12px] lg:text-sm flex items-center justify-center gap-2 transition-all ${enableShadow ? 'bg-cyan-500/10 border-cyan-500 text-cyan-600 dark:text-cyan-400' : 'bg-white dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400'}`}
                                    >
                                        {enableShadow ? <CheckIcon /> : null}
                                        {enableShadow ? (isEn ? 'Shadow ON' : '已开启阴影') : (isEn ? 'Shadow OFF' : '开启阴影')}
                                    </button>
                                </div>

                                {/* Canvas Ratio */}
                                <div className="space-y-2">
                                    <div className="flex items-center gap-2 text-zinc-500 dark:text-zinc-400 mb-1">
                                        <RatioIcon />
                                        <span className={`text-[12px] lg:text-sm ${txtClass('font-bold')}`}>画布比例 (Canvas)</span>
                                    </div>
                                    <div className="grid grid-cols-3 gap-2">
                                        {[
                                            { id: 'original', label: '原图' },
                                            { id: '1:1', label: '1:1' },
                                            { id: '3:4', label: '3:4' }
                                        ].map(r => (
                                            <button 
                                                key={r.id}
                                                onClick={() => setCanvasRatio(r.id as CanvasRatio)}
                                                className={`py-1.5 rounded-md text-[10px] lg:text-xs border transition-all ${canvasRatio === r.id ? 'bg-cyan-600 text-white border-cyan-600' : 'bg-zinc-50 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400'}`}
                                            >
                                                {r.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}
                     </div>

                     {/* Result Actions */}
                     {mode === EditorMode.PREVIEW && (
                        <div className="glass-panel p-4 lg:p-6 rounded-lg flex flex-col gap-3 lg:gap-4 animate-in fade-in slide-in-from-left-2">
                            <h3 className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 border-b border-zinc-200 dark:border-white/5 pb-2 ${txtClass('font-bold')}`}>{t.studio.export_config}</h3>
                            <select value={targetRes} onChange={e => setTargetRes(e.target.value as OutputResolution)} className={`w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-md px-2 py-2 lg:py-3 text-[12px] lg:text-sm text-zinc-800 dark:text-zinc-300 outline-none cursor-pointer ${txtClass()}`}>
                              <option value="original">{t.studio.res_original}</option>
                              <option value="1080p">{t.studio.res_1080p}</option>
                              <option value="2k">{t.studio.res_2k}</option>
                              <option value="4k">{t.studio.res_4k}</option>
                           </select>
                           <button onClick={downloadResult} className={`w-full py-2 lg:py-3 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 rounded-md text-xs lg:text-sm hover:bg-black dark:hover:bg-white transition-all flex items-center justify-center gap-2 shadow-lg ${txtClass('font-bold')}`}>
                              <DownloadIcon /> {t.studio.download_png}
                           </button>
                        </div>
                     )}
                  </div>

                  {/* Center: Canvas Area */}
                  <div className="flex-1 flex flex-col gap-4 lg:gap-6 min-h-0 order-1 lg:order-2">
                     <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6 h-full min-h-[400px] lg:min-h-0">
                        {/* Source View */}
                        <div className="glass-panel rounded-lg relative overflow-hidden flex flex-col">
                           <div className="h-8 lg:h-10 border-b border-zinc-200 dark:border-white/5 flex items-center px-3 lg:px-4 bg-zinc-50/80 dark:bg-zinc-800/80 justify-between">
                              <span className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 ${txtClass('font-bold')}`}>{t.studio.input_source}</span>
                              {mode === EditorMode.PREPARING && <span className={`text-[12px] lg:text-sm text-cyan-600 dark:text-cyan-400 animate-pulse ${txtClass('font-bold')}`}>{t.studio.edit_mode}</span>}
                           </div>
                           <div ref={containerRef} className="flex-1 relative overflow-hidden bg-zinc-100/50 dark:bg-zinc-900/50 flex items-center justify-center min-h-[200px]">
                                {imgSize && (
                                  <div className="relative shadow-2xl border border-zinc-200 dark:border-white/5" style={{ maxWidth: '90%', maxHeight: '90%', aspectRatio: `${imgSize.w}/${imgSize.h}` }}>
                                      <img src={rawImage!} className="w-full h-full object-contain pointer-events-none select-none opacity-80" />
                                      <canvas 
                                        ref={canvasRef}
                                        className="absolute inset-0 w-full h-full cursor-crosshair touch-none mix-blend-screen"
                                        onMouseDown={startDrawing}
                                        onMouseMove={draw}
                                        onMouseUp={stopDrawing}
                                        onMouseLeave={stopDrawing}
                                        onTouchStart={startDrawing}
                                        onTouchMove={draw}
                                        onTouchEnd={stopDrawing}
                                      />
                                  </div>
                                )}
                           </div>
                        </div>

                        {/* Result View (E-commerce Preview) */}
                        <div className="glass-panel rounded-lg relative overflow-hidden flex flex-col">
                           <div className="h-8 lg:h-10 border-b border-zinc-200 dark:border-white/5 flex items-center px-3 lg:px-4 bg-zinc-50/80 dark:bg-zinc-800/80 justify-between">
                              <span className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 ${txtClass('font-bold')}`}>{t.studio.output_result}</span>
                              <span className={`text-[12px] lg:text-sm px-2 py-0.5 rounded ${mode === EditorMode.PREVIEW ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'text-zinc-400'} ${txtClass('font-bold')}`}>
                                {mode === EditorMode.PROCESSING ? t.studio.process_processing : mode === EditorMode.PREVIEW ? t.studio.status_done : t.studio.status_waiting}
                              </span>
                           </div>
                           <div className={`flex-1 relative overflow-hidden flex items-center justify-center bg-zinc-100/50 dark:bg-zinc-900/50 min-h-[200px]`}>
                              {mode === EditorMode.PREPARING && (
                                 <div className="text-center opacity-30">
                                    <div className={`text-sm lg:text-base text-zinc-400 ${txtClass()}`}>{t.studio.waiting_action}</div>
                                 </div>
                              )}
                              {mode === EditorMode.PROCESSING && (
                                 <div className="flex flex-col items-center gap-4">
                                    <div className="w-16 h-16 lg:w-20 lg:h-20 relative">
                                        <div className="absolute inset-0 border-4 border-zinc-200 dark:border-zinc-700 rounded-full"></div>
                                        <div className="absolute inset-0 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
                                    </div>
                                    <div className={`text-xs lg:text-sm text-cyan-600 dark:text-cyan-500 animate-pulse ${txtClass()}`}>{t.studio.segmenting}</div>
                                 </div>
                              )}
                              {mode === EditorMode.PREVIEW && result && (
                                 <div 
                                    className={`relative flex items-center justify-center transition-all duration-300 shadow-sm ${!bgColor ? 'canvas-checkered' : ''}`}
                                    style={{
                                        width: canvasRatio === 'original' ? '90%' : 'auto',
                                        height: canvasRatio === 'original' ? '90%' : '80%',
                                        aspectRatio: canvasRatio === 'original' ? 'auto' : canvasRatio.replace(':', '/'),
                                        backgroundColor: bgColor || 'transparent',
                                        maxWidth: '90%',
                                        maxHeight: '90%'
                                    }}
                                 >
                                    <img 
                                        src={result.processedUrl} 
                                        className="max-w-full max-h-full object-contain transition-all duration-300" 
                                        style={{
                                            filter: enableShadow ? 'drop-shadow(0px 10px 15px rgba(0,0,0,0.3))' : 'none',
                                            transform: canvasRatio !== 'original' ? 'scale(0.85)' : 'none' // Add some padding visually inside the canvas
                                        }}
                                    />
                                 </div>
                              )}
                           </div>
                        </div>
                     </div>
                  </div>

                </div>
              )}
            </div>
          ) : activeTab === AppTab.BATCH ? (
            <BatchProcessor lang={lang} />
          ) : activeTab === AppTab.DASHBOARD ? (
            <DashboardViewer lang={lang} />
          ) : (
            <ExcelProcessor lang={lang} />
          )}
        </div>
      </main>
    </div>
  );
};

export default App;