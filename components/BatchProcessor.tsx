
import React, { useState, useRef } from 'react';
import JSZip from 'jszip';
import { UploadIcon, TrashIcon, FolderIcon, CheckIcon, WandIcon, KeyIcon } from './Icons';
import { BatchTask, BatchConfig, Language } from '../types';
import { processImage } from '../services/geminiService';
import { TRANSLATIONS } from '../locales';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const DEFAULT_CONFIG: BatchConfig = {
  mode: 'basic', 
  resizeMode: 'width_ratio',
  targetWidth: 790, // Default to Detail Width
  targetHeight: 800,
  resizePercentage: 100,
  enableRename: false, 
  renamePrefix: 'IMG',
  renameSeparator: '-',
  renameStartSeq: '01', 
  format: 'original',
  quality: 90,
  paddingColor: '#FFFFFF',
  enableStitching: false,
  stitchLimit2MB: true 
};

interface BatchProcessorProps {
  lang: Language;
}

export const BatchProcessor: React.FC<BatchProcessorProps> = ({ lang }) => {
  const [tasks, setTasks] = useState<BatchTask[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [config, setConfig] = useState<BatchConfig>(DEFAULT_CONFIG);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatusText, setProcessingStatusText] = useState(""); // New state for detailed status
  const [isZipping, setIsZipping] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [filterKeyword, setFilterKeyword] = useState("");
  const [hoverPreviewId, setHoverPreviewId] = useState<string | null>(null);
  
  // Authentication State
  const [isAiUnlocked, setIsAiUnlocked] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authInput, setAuthInput] = useState("");
  const [authError, setAuthError] = useState(false);

  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText: string;
    isDestructive: boolean;
    onConfirm: () => void;
  } | null>(null);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const t = TRANSLATIONS[lang].batch;
  const isEn = lang === 'en';
  const txtClass = (base: string = '') => isEn ? `${base} font-bold font-mono uppercase tracking-wider` : `${base} font-normal`;

  // Derived Preset States
  const isTaobaoPreset = config.resizeMode === 'custom_canvas' && config.targetWidth === 800 && config.targetHeight === 800;
  const isDetailPreset = config.resizeMode === 'width_ratio' && config.targetWidth === 790;

  const generateSequence = (start: string, index: number): string => {
      if (/^\d+$/.test(start)) {
          const num = parseInt(start, 10);
          const nextNum = num + index;
          return String(nextNum).padStart(start.length, '0');
      }
      
      const toBase10 = (str: string) => {
          let val = 0;
          for (let i = 0; i < str.length; i++) {
              val = val * 26 + (str.charCodeAt(i) - (str[i] >= 'a' ? 97 : 65) + 1);
          }
          return val - 1; 
      };
      
      const toBase26 = (num: number, isUpper: boolean) => {
          let str = "";
          num += 1; 
          while (num > 0) {
              num--;
              str = String.fromCharCode((isUpper ? 65 : 97) + (num % 26)) + str;
              num = Math.floor(num / 26);
          }
          return str || (isUpper ? "A" : "a");
      };

      if (/^[a-zA-Z]+$/.test(start)) {
          const isUpper = start[0] >= 'A' && start[0] <= 'Z';
          const base10 = toBase10(start);
          return toBase26(base10 + index, isUpper);
      }
      return `${start}${index}`;
  };

  const applyPreset = (type: 'taobao' | 'detail') => {
      if (type === 'taobao') {
          setConfig(prev => ({
              ...prev,
              resizeMode: 'custom_canvas',
              targetWidth: 800,
              targetHeight: 800,
              paddingColor: '#FFFFFF',
              format: 'jpeg'
          }));
      } else if (type === 'detail') {
          setConfig(prev => ({
              ...prev,
              resizeMode: 'width_ratio',
              targetWidth: 790,
          }));
      }
  };

  const processNewFiles = (files: File[]) => {
    if (files.length === 0) return;
    const newTasksPromises = files.filter(f => f.type.startsWith('image/')).map(async file => {
        const url = URL.createObjectURL(file);
        const dims = await new Promise<{w:number, h:number}>(resolve => {
           const img = new Image(); img.onload = () => resolve({w: img.width, h: img.height}); img.onerror = () => resolve({w: 0, h: 0}); img.src = url;
        });
        return {
          id: Math.random().toString(36).substr(2, 9) + Date.now().toString(36),
          file, originalPreview: url, originalWidth: dims.w, originalHeight: dims.h, status: 'pending' as const
        };
      });
    Promise.all(newTasksPromises).then(newTasks => {
        setTasks(prev => {
            const combined = [...prev, ...newTasks];
            return combined.sort((a, b) => collator.compare(a.file.name, b.file.name));
        });
    });
  };

  const handleFiles = (e: React.ChangeEvent<HTMLInputElement>) => { if (e.target.files) processNewFiles(Array.from(e.target.files)); if (fileInputRef.current) fileInputRef.current.value = ''; };
  const handleFolder = (e: React.ChangeEvent<HTMLInputElement>) => { if (e.target.files) processNewFiles(Array.from(e.target.files)); if (folderInputRef.current) folderInputRef.current.value = ''; };
  const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); setIsDragOver(true); };
  const handleDragLeave = (e: React.DragEvent) => { e.preventDefault(); setIsDragOver(false); };
  const handleDrop = async (e: React.DragEvent) => {
      e.preventDefault(); setIsDragOver(false);
      const items = Array.from(e.dataTransfer.items);
      const collectedFiles: File[] = [];
      const traverse = (entry: any): Promise<void> => {
          return new Promise((resolve) => {
              if (entry.isFile) entry.file((file: File) => { if (file.type.startsWith('image/')) collectedFiles.push(file); resolve(); });
              else if (entry.isDirectory) { const dirReader = entry.createReader(); dirReader.readEntries((entries: any[]) => { if (entries.length > 0) Promise.all(entries.map(traverse)).then(() => resolve()); else resolve(); }); } else resolve();
          });
      };
      await Promise.all(items.map((item: any) => { const entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null; if (entry) return traverse(entry); const f = item.getAsFile ? item.getAsFile() : null; if (f && f.type.startsWith('image/')) collectedFiles.push(f); return Promise.resolve(); }));
      processNewFiles(collectedFiles);
  };

  const getFilteredTasks = () => { if (!filterKeyword) return tasks; const kw = filterKeyword.toLowerCase(); return tasks.filter(t => t.file.name.toLowerCase().includes(kw)); };
  const filteredTasks = getFilteredTasks();
  // Calculate Pending Count
  const pendingCount = filteredTasks.filter(t => t.status === 'pending' || t.status === 'failed').length;

  const isAllSelected = filteredTasks.length > 0 && filteredTasks.every(t => selectedIds.has(t.id));
  const isIndeterminate = selectedIds.size > 0 && !isAllSelected;
  const handleSelectAll = () => { const newSet = new Set(selectedIds); if (isAllSelected) filteredTasks.forEach(t => newSet.delete(t.id)); else filteredTasks.forEach(t => newSet.add(t.id)); setSelectedIds(newSet); };
  const toggleSelect = (id: string, e?: React.MouseEvent) => { e?.stopPropagation(); const newSet = new Set(selectedIds); if (newSet.has(id)) newSet.delete(id); else newSet.add(id); setSelectedIds(newSet); };
  const removeTask = (id: string, e?: React.MouseEvent) => { e?.stopPropagation(); setTasks(prev => prev.filter(t => t.id !== id)); setSelectedIds(prev => { const next = new Set(prev); next.delete(id); return next; }); };
  const handleDeleteSelected = () => { if (selectedIds.size === 0) return; setConfirmDialog({ isOpen: true, title: t.confirm_delete_title, message: t.confirm_delete_msg, confirmText: t.confirm, isDestructive: true, onConfirm: () => { setTasks(prev => prev.filter(t => !selectedIds.has(t.id))); setSelectedIds(new Set()); setConfirmDialog(null); } }); };
  const handleClearAll = () => { if (tasks.length === 0) return; setConfirmDialog({ isOpen: true, title: t.confirm_clear_title, message: t.confirm_clear_msg, confirmText: t.clear, isDestructive: true, onConfirm: () => { setTasks([]); setSelectedIds(new Set()); setFilterKeyword(""); if (fileInputRef.current) fileInputRef.current.value = ''; if (folderInputRef.current) folderInputRef.current.value = ''; setConfirmDialog(null); } }); };

  const processImageLocal = async (task: BatchTask, currentSeqIdx: number): Promise<BatchTask> => {
      let sourceUrl = task.originalPreview;
      if (config.mode === 'ai_cutout') {
          try {
             const blob = await fetch(task.originalPreview).then(r => r.blob());
             const reader = new FileReader();
             const base64 = await new Promise<string>((resolve) => { reader.onloadend = () => resolve(reader.result as string); reader.readAsDataURL(blob); });
             sourceUrl = await processImage(base64, 'cutout', { subjectHint: 'batch_auto' });
          } catch (error: any) { 
              let errMsg = error.message || 'AI Processing Failed';
              // Standardize error message for tooltip
              if (errMsg.includes('429') || errMsg.includes('quota')) errMsg = 'Quota Exceeded (429)';
              else if (errMsg.includes('API_KEY')) errMsg = 'Missing API Key';
              
              return { ...task, status: 'failed', error: errMsg }; 
          }
      }

      return new Promise((resolve) => {
        const img = new Image(); img.crossOrigin = "anonymous";
        img.onload = () => {
            const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d');
            if (!ctx) return resolve({...task, status: 'failed', error: 'Canvas Error'});
            let finalW = task.originalWidth; let finalH = task.originalHeight;
            let drawX = 0, drawY = 0, drawW = finalW, drawH = finalH;

            if (config.resizeMode === 'width_ratio') { finalW = config.targetWidth; finalH = Math.round(task.originalHeight * (finalW / task.originalWidth)); drawW = finalW; drawH = finalH; }
            else if (config.resizeMode === 'height_ratio') { finalH = config.targetHeight; finalW = Math.round(task.originalWidth * (finalH / task.originalHeight)); drawW = finalW; drawH = finalH; }
            else if (config.resizeMode === 'custom_canvas') { finalW = config.targetWidth; finalH = config.targetHeight; const scale = Math.min(finalW / task.originalWidth, finalH / task.originalHeight); drawW = Math.round(task.originalWidth * scale); drawH = Math.round(task.originalHeight * scale); drawX = (finalW - drawW) / 2; drawY = (finalH - drawH) / 2; }
            else if (config.resizeMode === 'percentage') { const ratio = config.resizePercentage / 100; finalW = Math.round(task.originalWidth * ratio); finalH = Math.round(task.originalHeight * ratio); drawW = finalW; drawH = finalH; }

            canvas.width = finalW; canvas.height = finalH;
            
            let mimeType = 'image/jpeg'; let ext = 'jpg';
            if (config.mode === 'ai_cutout' && config.format === 'original') { mimeType = 'image/png'; ext = 'png'; }
            else if (config.format === 'original') { mimeType = task.file.type; const originalExt = task.file.name.split('.').pop(); ext = originalExt ? originalExt.toLowerCase() : 'jpg'; }
            else { mimeType = `image/${config.format}`; ext = config.format; }

            const isTransparentSupported = ext === 'png' || ext === 'webp';
            if (!isTransparentSupported) {
                ctx.fillStyle = '#FFFFFF';
                ctx.fillRect(0, 0, finalW, finalH);
            } else {
                ctx.clearRect(0, 0, finalW, finalH);
            }

            ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, drawX, drawY, drawW, drawH);

            let newName = task.file.name;
            if (config.enableRename) {
                const seqStr = generateSequence(config.renameStartSeq, currentSeqIdx);
                newName = `${config.renamePrefix}${config.renameSeparator}${seqStr}.${ext}`;
            } else { newName = newName.replace(/\.[^/.]+$/, "") + "." + ext; }

            canvas.toBlob(blob => {
                if (blob) resolve({ ...task, status: 'completed', resultUrl: URL.createObjectURL(blob), processedFileName: newName, processedWidth: finalW, processedHeight: finalH });
                else resolve({...task, status: 'failed', error: 'Blob failed'});
            }, mimeType, config.quality / 100);
        };
        img.onerror = () => resolve({...task, status: 'failed', error: 'Image Load Error'}); img.src = sourceUrl;
      });
  };

  const handleAiModeClick = () => {
    // UPDATED: Allow selecting AI mode immediately without password
    setConfig(c => ({...c, mode: 'ai_cutout', format: 'png', paddingColor: 'transparent'}));
  };

  const handleUnlock = () => {
    if (authInput === '0914') {
      setIsAiUnlocked(true);
      setShowAuthModal(false);
      // Ensure mode is correct just in case
      setConfig(c => ({...c, mode: 'ai_cutout', format: 'png', paddingColor: 'transparent'}));
    } else {
      setAuthError(true);
    }
  };

  const startBatch = async () => {
      const visiblePending = filteredTasks.filter(t => t.status === 'pending' || t.status === 'failed');
      if (visiblePending.length === 0) { alert("没有待处理的图片"); return; }

      // Check for > 10 images limit
      if (config.mode === 'ai_cutout') {
          if (visiblePending.length > 10 && !isAiUnlocked) {
              setShowAuthModal(true);
              return;
          }
      }

      if (isProcessing) return;
      setIsProcessing(true);
      
      let seqCounter = 0;
      const processedResults: Map<string, BatchTask> = new Map();

      // IMPORTANT: Free Tier has a rate limit of ~15 Requests Per Minute (RPM).
      // We must process sequentially with a delay to avoid 429 Quota Exceeded.
      // Increased to 6000ms (6 seconds) = 10 requests per minute max.
      const RATE_LIMIT_DELAY_MS = 6000; 
      
      for (let i = 0; i < visiblePending.length; i++) {
          const task = visiblePending[i];
          
          // Update Status Text
          setProcessingStatusText(`${i + 1}/${visiblePending.length}`);

          setTasks(prev => prev.map(t => t.id === task.id ? {...t, status: 'processing', error: undefined} : t));
          
          const resultTask = await processImageLocal(task, seqCounter);
          processedResults.set(task.id, resultTask);
          setTasks(prev => prev.map(t => t.id === task.id ? resultTask : t));
          
          if (config.enableRename) seqCounter++;

          // If AI mode and not the last item, wait to prevent rate limiting
          if (config.mode === 'ai_cutout' && i < visiblePending.length - 1) {
              await new Promise(resolve => setTimeout(resolve, RATE_LIMIT_DELAY_MS));
          }
      }

      setIsProcessing(false);
      setProcessingStatusText("");
      if (config.enableStitching) {
          const completedInView = filteredTasks.map(t => processedResults.get(t.id) || t).filter(t => t.status === 'completed');
          if (completedInView.length > 0) stitchImages(completedInView);
      }
  };
  
  const retryTask = async (task: BatchTask) => {
      if (isProcessing) return;
      setTasks(prev => prev.map(t => t.id === task.id ? {...t, status: 'processing', error: undefined} : t));
      const resultTask = await processImageLocal(task, 0); 
      setTasks(prev => prev.map(t => t.id === task.id ? resultTask : t));
  };

  const downloadZip = async () => {
      const completed = tasks.filter(t => t.status === 'completed' && t.resultUrl);
      if (completed.length === 0) return;
      setIsZipping(true);
      try {
        const zip = new JSZip();
        const folderName = `SnapEdit_Batch_${new Date().toISOString().slice(0,10)}`;
        const folder = zip.folder(folderName);
        for (const t of completed) { const response = await fetch(t.resultUrl!); const blob = await response.blob(); folder?.file(t.processedFileName || `image_${t.id}.jpg`, blob); }
        const content = await zip.generateAsync({ type: 'blob' });
        const link = document.createElement('a'); link.href = URL.createObjectURL(content); link.download = `${folderName}.zip`; document.body.appendChild(link); link.click(); document.body.removeChild(link);
      } catch (err) { alert("打包失败"); } finally { setIsZipping(false); }
  };
  
  const stitchImages = async (tasksToStitch: BatchTask[]) => {
      if (tasksToStitch.length === 0) return;
      try {
        const maxWidth = Math.max(...tasksToStitch.map(t => t.processedWidth || 0));
        const totalHeight = tasksToStitch.reduce((acc, t) => acc + (t.processedHeight || 0), 0);
        
        const canvas = document.createElement('canvas'); canvas.width = maxWidth; canvas.height = totalHeight;
        const ctx = canvas.getContext('2d'); if (!ctx) return;
        ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, canvas.width, canvas.height);

        let currentY = 0;
        for (const t of tasksToStitch) {
             if (!t.resultUrl) continue;
             const img = await new Promise<HTMLImageElement>((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = t.resultUrl!; });
             const x = (maxWidth - img.width) / 2; ctx.drawImage(img, x, currentY); currentY += img.height;
        }
        
        let quality = 0.92;
        let blob: Blob | null = null;
        const tryCompress = async (q: number) => new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', q));
        blob = await tryCompress(quality);
        if (config.stitchLimit2MB && blob && blob.size > 2 * 1024 * 1024) {
            while (blob && blob.size > 2 * 1024 * 1024 && quality > 0.1) {
                quality -= 0.1;
                blob = await tryCompress(quality);
            }
        }
        if (blob) {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a'); link.href = url; link.download = `Stitched_Image_${Date.now()}.jpg`; document.body.appendChild(link); link.click(); document.body.removeChild(link);
        }
      } catch (err) { alert("拼图失败"); }
  };

  return (
    <div className="flex flex-col lg:flex-row h-full w-full gap-4 lg:gap-6 max-w-[1800px] mx-auto animate-in fade-in max-h-full">
        {/* Left Column: Canvas/List Area - Added min-h-0 and max-h-full to strictly constrain height */}
        <div className="flex-1 flex flex-col min-h-0 max-h-full glass-panel rounded-lg overflow-hidden order-1 lg:order-1">
            {/* Toolbar - Scaled */}
            <div className="h-auto py-2 lg:py-0 lg:h-14 border-b border-zinc-200 dark:border-white/5 bg-zinc-50/80 dark:bg-zinc-800/80 flex flex-wrap lg:flex-nowrap items-center justify-between px-4 lg:px-6 shrink-0 gap-2">
                <div className="flex flex-wrap items-center gap-2 lg:gap-3">
                    <button type="button" onClick={() => fileInputRef.current?.click()} className={`h-7 lg:h-9 px-3 lg:px-4 flex items-center gap-2 bg-cyan-600 hover:bg-cyan-500 text-white text-[12px] lg:text-sm rounded-sm transition-all shadow-sm ${txtClass('font-bold')}`}><UploadIcon /> {t.add_images}</button>
                    <button type="button" onClick={() => folderInputRef.current?.click()} className={`h-7 lg:h-9 px-3 lg:px-4 flex items-center gap-2 bg-white dark:bg-zinc-850 border border-zinc-200 dark:border-white/10 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-300 text-[12px] lg:text-sm rounded-sm transition-all ${txtClass('font-bold')}`}><FolderIcon /> <span className="hidden sm:inline">{t.add_folder}</span></button>
                    {tasks.length > 0 && selectedIds.size === 0 && (<button type="button" onClick={handleClearAll} disabled={isProcessing} className={`h-7 lg:h-9 px-3 lg:px-4 flex items-center gap-1 bg-transparent border border-red-500/20 text-red-500 dark:text-red-400 hover:bg-red-500/10 text-[12px] lg:text-sm rounded-sm transition-all disabled:opacity-50 ${txtClass('font-bold')}`}><TrashIcon /></button>)}
                    <div className="h-4 lg:h-5 w-px bg-zinc-300 dark:bg-white/10 mx-2 hidden lg:block"></div>
                    <div className="flex items-center gap-2">
                         <button type="button" onClick={handleSelectAll} disabled={filteredTasks.length === 0} className={`h-7 lg:h-9 px-3 lg:px-4 flex items-center gap-2 bg-transparent hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-sm text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 transition-all disabled:opacity-50 ${txtClass('font-bold')}`}><div className={`w-3 h-3 rounded-sm border flex items-center justify-center transition-all ${isAllSelected ? 'bg-cyan-600 border-cyan-600' : 'border-zinc-400 dark:border-zinc-600 bg-white dark:bg-zinc-800'}`}>{isAllSelected && <CheckIcon />} {isIndeterminate && <div className="w-2 h-0.5 bg-zinc-400"></div>}</div> <span className="hidden sm:inline">{t.select_all}</span></button>
                         {selectedIds.size > 0 && (<button type="button" onClick={handleDeleteSelected} className={`h-7 lg:h-9 px-3 lg:px-4 flex items-center gap-1 bg-red-500/10 border border-red-500/30 text-red-500 dark:text-red-400 hover:bg-red-500/20 text-[12px] lg:text-sm rounded-sm transition-all ${txtClass('font-bold')}`}><TrashIcon /> ({selectedIds.size})</button>)}
                    </div>
                </div>
                <div className="flex items-center gap-3 w-full lg:w-auto mt-2 lg:mt-0">
                     <div className={`text-[12px] lg:text-sm text-zinc-500 whitespace-nowrap ${txtClass('font-bold')}`}>{filterKeyword ? `${filteredTasks.length}/${tasks.length}` : `${t.total}: ${tasks.length}`}</div>
                     <input type="text" placeholder={t.filter_placeholder} value={filterKeyword} onChange={e => setFilterKeyword(e.target.value)} className={`h-7 lg:h-9 bg-white dark:bg-zinc-950/50 border border-zinc-200 dark:border-white/10 rounded-sm px-2 text-[12px] lg:text-sm text-zinc-800 dark:text-zinc-300 outline-none focus:border-cyan-500/50 w-full lg:w-48 ${txtClass()}`}/>
                </div>
                <input type="file" multiple ref={fileInputRef} className="hidden" onChange={handleFiles} accept="image/png, image/jpeg, image/webp, image/bmp, image/tiff, image/gif, image/x-icon" />
                <input type="file" ref={folderInputRef} className="hidden" onChange={handleFolder} {...{ webkitdirectory: "", directory: "" } as any} />
            </div>

            {/* List Content - Scrollable Area */}
            <div className={`flex-1 overflow-y-auto relative p-4 lg:p-6 transition-colors duration-200 ${isDragOver ? 'bg-cyan-500/5' : ''}`} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop} onClick={() => setSelectedIds(new Set())}>
                {isDragOver && (<div className="absolute inset-0 z-50 flex items-center justify-center pointer-events-none"><div className={`bg-cyan-600/90 backdrop-blur text-white px-8 py-4 rounded-lg shadow-2xl text-sm border border-cyan-400 ${txtClass('font-bold tracking-widest')}`}>{t.drop_files}</div></div>)}
                {filteredTasks.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center pointer-events-none select-none">
                        <div className="w-24 h-24 mb-6 rounded-3xl bg-zinc-50 dark:bg-zinc-800/50 border-2 border-dashed border-zinc-200 dark:border-white/10 flex items-center justify-center text-zinc-300 dark:text-zinc-600">
                             <UploadIcon width="40" height="40" strokeWidth="1.5" />
                        </div>
                        <p className={`text-sm text-zinc-500 dark:text-zinc-400 ${txtClass()}`}>
                            {t.empty_hint}
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 lg:gap-6 pb-20 lg:pb-0">
                        {filteredTasks.map(task => {
                            const isSelected = selectedIds.has(task.id);
                            return (
                                <div key={task.id} onClick={(e) => toggleSelect(task.id, e)} className={`group relative bg-white dark:bg-zinc-850 rounded-md border overflow-hidden hover:border-cyan-500/50 transition-all duration-200 cursor-pointer ${isSelected ? 'ring-1 ring-cyan-500 border-cyan-500' : 'border-zinc-200 dark:border-white/5'}`}>
                                    <div className="absolute top-2 left-2 z-10"><div className={`w-4 h-4 rounded-sm border flex items-center justify-center transition-all ${isSelected ? 'bg-cyan-600 border-cyan-600 text-white' : 'bg-white/80 dark:bg-black/50 border-zinc-300 dark:border-zinc-500 group-hover:border-cyan-500'}`}>{isSelected && <CheckIcon />}</div></div>
                                    <div className="aspect-square bg-zinc-100 dark:bg-zinc-950/50 relative overflow-hidden canvas-checkered">
                                        <img src={hoverPreviewId === task.id ? task.originalPreview : (task.status === 'completed' ? task.resultUrl : task.originalPreview)} className="w-full h-full object-contain p-2 transition-opacity duration-200" loading="lazy"/>
                                        {task.status === 'processing' && (<div className="absolute inset-0 bg-white/60 dark:bg-black/60 backdrop-blur-sm flex items-center justify-center"><div className="w-5 h-5 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin"></div></div>)}
                                        {task.status === 'completed' && (<div className={`absolute bottom-1 right-1 bg-emerald-500/20 border border-emerald-500/50 text-emerald-600 dark:text-emerald-400 text-[10px] px-1.5 py-0.5 rounded-sm backdrop-blur-md ${txtClass()}`}>{t.status_done}</div>)}
                                        {task.status === 'failed' && (
                                            <div className="absolute inset-0 bg-white/80 dark:bg-black/60 backdrop-blur-[1px] flex items-center justify-center" title={task.error || "Processing failed"}>
                                                <button onClick={(e) => { e.stopPropagation(); retryTask(task); }} className={`px-2 py-1 bg-red-500/20 border border-red-500/50 text-red-500 dark:text-red-400 text-[10px] rounded-sm hover:bg-red-500/30 ${txtClass('font-bold')}`}>
                                                    {t.retry}
                                                </button>
                                            </div>
                                        )}
                                        {task.status === 'completed' && (<div className="absolute top-2 left-9 z-20 opacity-0 group-hover:opacity-100 transition-opacity duration-200"><div className="w-5 h-5 bg-white/90 dark:bg-black/70 rounded-sm flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-cyan-500 cursor-help shadow-sm" onMouseEnter={() => setHoverPreviewId(task.id)} onMouseLeave={() => setHoverPreviewId(null)} onClick={(e) => e.stopPropagation()} title="Compare"><div className="w-3 h-3 border-2 border-current rounded-full"></div></div></div>)}
                                    </div>
                                    <div className="p-2 lg:p-3 bg-zinc-50 dark:bg-zinc-800/50 border-t border-zinc-200 dark:border-white/5">
                                        <div className={`text-[12px] lg:text-sm text-zinc-700 dark:text-zinc-300 truncate ${txtClass()}`} title={task.file.name}>{task.file.name}</div>
                                        <div className={`flex justify-between items-center mt-1 ${txtClass()}`}><div className="text-[10px] lg:text-xs text-zinc-500">{task.status === 'completed' ? (<span className="text-cyan-600 dark:text-cyan-500">{task.processedWidth}x{task.processedHeight}</span>) : (<span>{task.originalWidth}x{task.originalHeight}</span>)}</div></div>
                                    </div>
                                    <button type="button" onClick={(e) => removeTask(task.id, e)} className="absolute top-2 right-2 p-1 bg-white/80 dark:bg-black/50 text-zinc-400 hover:text-red-500 rounded-sm opacity-0 group-hover:opacity-100 transition-all z-20 shadow-sm"><TrashIcon /></button>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>

        {/* Right Column: Settings Panel - Scaled Width (w-80 -> xl:w-96) */}
        <div className="w-full lg:w-80 xl:w-96 shrink-0 flex flex-col gap-4 order-2 lg:order-2 h-auto max-h-[50vh] lg:max-h-full">
             <div className="glass-panel p-4 lg:p-6 rounded-lg flex-1 flex flex-col gap-5 lg:gap-6 overflow-y-auto">
                <div className="flex items-center gap-2 border-b border-zinc-200 dark:border-white/5 pb-2">
                    <div className="w-1 h-3 bg-cyan-500 rounded-sm"></div>
                    <h3 className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 uppercase tracking-widest ${txtClass('font-bold')}`}>{t.config_title}</h3>
                </div>

                <div className="space-y-2 lg:space-y-3">
                    <span className={`text-[12px] lg:text-sm text-zinc-500 uppercase ${txtClass('font-bold')}`}>{t.mode}</span>
                    <div className="flex p-1 bg-zinc-100 dark:bg-zinc-900 rounded-md border border-zinc-200 dark:border-white/5">
                        <button type="button" onClick={() => setConfig(c => ({...c, mode: 'basic', format: 'original'}))} className={`flex-1 py-1.5 lg:py-2 text-[12px] lg:text-sm rounded-sm transition-all ${config.mode === 'basic' ? 'bg-white dark:bg-zinc-800 text-cyan-600 dark:text-cyan-400 shadow-sm' : 'text-zinc-500 dark:text-zinc-600 hover:text-zinc-800 dark:hover:text-zinc-400'} ${txtClass('font-bold')}`}>{t.mode_resize}</button>
                        <button type="button" onClick={handleAiModeClick} className={`flex-1 py-1.5 lg:py-2 text-[12px] lg:text-sm rounded-sm transition-all flex items-center justify-center gap-1 ${config.mode === 'ai_cutout' ? 'bg-white dark:bg-zinc-800 text-indigo-600 dark:text-indigo-400 shadow-sm' : 'text-zinc-500 dark:text-zinc-600 hover:text-zinc-800 dark:hover:text-zinc-400'} ${txtClass('font-bold')}`}>
                           {t.mode_ai}
                        </button>
                    </div>
                </div>

                <div className="space-y-2 lg:space-y-3">
                    <span className={`text-[12px] lg:text-sm text-zinc-500 uppercase ${txtClass('font-bold')}`}>{t.presets}</span>
                    <div className="grid grid-cols-2 gap-2">
                         <button type="button" onClick={() => applyPreset('taobao')} className={`px-2 py-1.5 lg:py-2 border rounded-sm text-[12px] lg:text-sm transition-all text-left ${isTaobaoPreset ? 'bg-orange-500/10 border-orange-500 text-orange-600 dark:text-orange-400 shadow-sm' : 'bg-transparent border-zinc-200 dark:border-white/5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'} ${txtClass('font-bold')}`}>{t.preset_taobao}</button>
                         <button type="button" onClick={() => applyPreset('detail')} className={`px-2 py-1.5 lg:py-2 border rounded-sm text-[12px] lg:text-sm transition-all text-left ${isDetailPreset ? 'bg-indigo-500/10 border-indigo-500 text-indigo-600 dark:text-indigo-400 shadow-sm' : 'bg-transparent border-zinc-200 dark:border-white/5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'} ${txtClass('font-bold')}`}>{t.preset_detail}</button>
                    </div>
                </div>

                <div className="space-y-2 lg:space-y-3">
                    <span className={`text-[12px] lg:text-sm text-zinc-500 uppercase ${txtClass('font-bold')}`}>{t.dimensions}</span>
                    <div className="grid grid-cols-2 gap-2">
                        {[
                            { id: 'width_ratio', label: t.rule_width },
                            { id: 'height_ratio', label: t.rule_height },
                            { id: 'custom_canvas', label: t.rule_canvas },
                            { id: 'percentage', label: t.rule_percent }
                        ].map((item) => (
                            <button key={item.id} type="button" onClick={() => setConfig(c=>({...c, resizeMode: item.id as any}))} className={`px-2 py-1.5 lg:py-2 text-[12px] lg:text-sm rounded-sm border transition-all ${txtClass('font-bold')} ${config.resizeMode === item.id ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-600 dark:text-cyan-400' : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-white/5 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800'}`}>
                                {item.label}
                            </button>
                        ))}
                    </div>
                    <div className="bg-zinc-50 dark:bg-zinc-950/50 p-3 lg:p-4 rounded-md border border-zinc-200 dark:border-white/5 space-y-3">
                        {config.resizeMode === 'percentage' ? (
                            <div><label className={`text-[12px] lg:text-sm text-zinc-500 mb-1 block ${txtClass()}`}>{t.scale}: <span className="text-zinc-800 dark:text-zinc-300">{config.resizePercentage}%</span></label><input type="range" min="1" max="200" value={config.resizePercentage} onChange={e => setConfig(c=>({...c, resizePercentage: Number(e.target.value)}))} className="w-full h-1 bg-zinc-300 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-cyan-500"/></div>
                        ) : (
                            <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className={`text-[12px] lg:text-sm text-zinc-500 mb-1 block ${txtClass()}`}>{t.width_px}</label>
                                  {config.resizeMode === 'height_ratio' ? (
                                    <div className={`w-full text-[12px] lg:text-sm bg-zinc-100 dark:bg-zinc-900/50 border border-zinc-200 dark:border-white/5 rounded-sm px-2 py-1.5 lg:py-2 text-zinc-400 dark:text-zinc-600 ${txtClass()}`}>{t.auto_scale}</div>
                                  ) : (
                                    <input type="number" value={config.targetWidth} onChange={e => setConfig(c=>({...c, targetWidth: Number(e.target.value)}))} className={`w-full text-[12px] lg:text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-sm px-2 py-1.5 lg:py-2 focus:border-cyan-500/50 text-zinc-800 dark:text-zinc-300 outline-none transition-all ${txtClass()}`}/>
                                  )}
                                </div>
                                <div>
                                  <label className={`text-[12px] lg:text-sm text-zinc-500 mb-1 block ${txtClass()}`}>{t.height_px}</label>
                                  {config.resizeMode === 'width_ratio' ? (
                                    <div className={`w-full text-[12px] lg:text-sm bg-zinc-100 dark:bg-zinc-900/50 border border-zinc-200 dark:border-white/5 rounded-sm px-2 py-1.5 lg:py-2 text-zinc-400 dark:text-zinc-600 ${txtClass()}`}>{t.auto_scale}</div>
                                  ) : (
                                    <input type="number" value={config.targetHeight} onChange={e => setConfig(c=>({...c, targetHeight: Number(e.target.value)}))} className={`w-full text-[12px] lg:text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-sm px-2 py-1.5 lg:py-2 focus:border-cyan-500/50 text-zinc-800 dark:text-zinc-300 outline-none transition-all ${txtClass()}`}/>
                                  )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                <div className="space-y-2 lg:space-y-3">
                    <div className="flex items-center justify-between">
                        <span className={`text-[12px] lg:text-sm text-zinc-500 uppercase ${txtClass('font-bold')}`}>{t.rename}</span>
                        <input type="checkbox" checked={config.enableRename} onChange={e => setConfig(c=>({...c, enableRename: e.target.checked}))} className="w-3.5 h-3.5 accent-cyan-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                    </div>
                    {config.enableRename && (
                        <div className="flex gap-1 bg-zinc-50 dark:bg-zinc-950/50 p-1.5 rounded-md border border-zinc-200 dark:border-white/5">
                            <input type="text" placeholder={t.prefix} value={config.renamePrefix} onChange={e => setConfig(c=>({...c, renamePrefix: e.target.value}))} className={`w-12 min-w-0 text-[12px] lg:text-sm border-none bg-transparent focus:ring-0 text-center text-cyan-600 dark:text-cyan-400 placeholder-zinc-400 dark:placeholder-zinc-700 ${txtClass()}`} />
                            <span className="text-zinc-400 dark:text-zinc-700">-</span>
                            <input type="text" placeholder={t.separator} value={config.renameSeparator} onChange={e => setConfig(c=>({...c, renameSeparator: e.target.value}))} className={`flex-1 min-w-0 text-[12px] lg:text-sm border-none bg-transparent focus:ring-0 text-center text-zinc-800 dark:text-zinc-300 placeholder-zinc-400 dark:placeholder-zinc-700 ${txtClass()}`} />
                            <span className="text-zinc-400 dark:text-zinc-700">-</span>
                            <input type="text" placeholder={t.seq} value={config.renameStartSeq} onChange={e => setConfig(c=>({...c, renameStartSeq: e.target.value}))} className={`flex-1 min-w-0 text-[12px] lg:text-sm border-none bg-transparent focus:ring-0 text-center text-emerald-600 dark:text-emerald-400 placeholder-zinc-400 dark:placeholder-zinc-700 ${txtClass()}`} />
                        </div>
                    )}
                </div>

                <div className="pt-2 border-t border-zinc-200 dark:border-white/5 space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                        {/* Output Format */}
                        <div className="space-y-1">
                            <span className={`text-[12px] lg:text-sm text-zinc-500 uppercase ${txtClass('font-bold')}`}>{t.output_fmt}</span>
                            <select value={config.format} onChange={e => setConfig(c=>({...c, format: e.target.value as any}))} className={`w-full text-[12px] lg:text-sm h-[38px] bg-white dark:bg-zinc-950/50 border border-zinc-200 dark:border-white/10 rounded-sm px-2 outline-none focus:border-cyan-500/50 text-zinc-800 dark:text-zinc-300 ${txtClass()}`}>
                                <option value="original">{t.fmt_original}</option>
                                <option value="jpeg">{t.fmt_jpeg}</option>
                                <option value="png">{t.fmt_png}</option>
                                <option value="webp">{t.fmt_webp}</option>
                            </select>
                        </div>

                        {/* Stitching */}
                        <div className="space-y-1">
                            <span className={`text-[12px] lg:text-sm text-zinc-500 uppercase ${txtClass('font-bold')}`}>{t.stitch}</span>
                            <div className="bg-zinc-50 dark:bg-zinc-950/50 border border-zinc-200 dark:border-white/5 rounded-sm px-2 flex items-center justify-between h-[38px]">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input type="checkbox" checked={config.enableStitching} onChange={e => setConfig(c=>({...c, enableStitching: e.target.checked}))} className="w-3.5 h-3.5 accent-emerald-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                                    <span className={`text-[11px] lg:text-xs text-zinc-700 dark:text-zinc-300 ${txtClass('font-bold')}`}>{t.stitch}</span>
                                </label>
                                {config.enableStitching && (
                                    <label className="flex items-center gap-1.5 animate-in fade-in slide-in-from-right-2">
                                        <input type="checkbox" checked={config.stitchLimit2MB} onChange={e => setConfig(c=>({...c, stitchLimit2MB: e.target.checked}))} className="w-3 h-3 accent-cyan-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                                        <span className={`text-[9px] lg:text-[10px] px-1 py-0.5 rounded-sm bg-cyan-100 dark:bg-cyan-900/30 text-cyan-700 dark:text-cyan-300 font-bold whitespace-nowrap ${txtClass()}`}>{t.limit_size}</span>
                                    </label>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Quality Row */}
                    {config.format !== 'png' && config.format !== 'original' && (
                        <div className="space-y-1 animate-in fade-in slide-in-from-top-1">
                            <div className="flex justify-between items-center">
                                <span className={`text-[12px] lg:text-sm text-zinc-500 uppercase ${txtClass('font-bold')}`}>{t.quality}</span>
                                <span className={`text-[10px] lg:text-xs text-cyan-600 dark:text-cyan-400 font-mono`}>{config.quality}%</span>
                            </div>
                            <input type="range" min="10" max="100" value={config.quality} onChange={e => setConfig(c=>({...c, quality: Number(e.target.value)}))} className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-cyan-500"/>
                        </div>
                    )}
                </div>
             </div>

             <div className="glass-panel p-4 rounded-lg grid grid-cols-2 gap-3 shrink-0">
                 <button type="button" onClick={startBatch} disabled={isProcessing || tasks.length === 0} className={`h-10 lg:h-12 rounded-md text-xs lg:text-sm shadow-lg hover:brightness-110 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 border border-transparent ${txtClass('font-bold')} ${config.mode === 'ai_cutout' ? 'bg-gradient-to-r from-purple-800 to-indigo-800 text-white' : 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950'}`}>
                    {isProcessing ? <div className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin"></div> : <WandIcon />}
                    {isProcessing ? (processingStatusText || t.btn_processing) : `${t.btn_process} (${pendingCount})`}
                 </button>
                 <button type="button" onClick={downloadZip} disabled={!tasks.some(t => t.status === 'completed') || isZipping} className={`h-10 lg:h-12 bg-zinc-200 dark:bg-zinc-800 border border-zinc-300 dark:border-white/5 text-zinc-700 dark:text-zinc-300 rounded-md text-[12px] lg:text-sm hover:bg-zinc-300 dark:hover:bg-zinc-700 transition-all flex items-center justify-center gap-1 disabled:opacity-50 ${txtClass('font-bold')}`}>
                    {isZipping ? t.btn_zipping : t.btn_download}
                 </button>
             </div>
        </div>

        {confirmDialog && confirmDialog.isOpen && (
            <div className="absolute inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm animate-in fade-in">
                <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-lg shadow-2xl w-full max-w-sm p-6">
                    <div className="flex flex-col items-center text-center">
                        <div className={`w-10 h-10 rounded-full flex items-center justify-center mb-4 ${confirmDialog.isDestructive ? 'bg-red-500/10 text-red-500' : 'bg-cyan-500/10 text-cyan-500'}`}>{confirmDialog.isDestructive ? <TrashIcon /> : <WandIcon />}</div>
                        <h3 className={`text-sm text-zinc-900 dark:text-white mb-2 ${txtClass('font-bold')}`}>{confirmDialog.title}</h3>
                        <p className={`text-xs text-zinc-500 dark:text-zinc-400 mb-6 ${txtClass()}`}>{confirmDialog.message}</p>
                        <div className="flex gap-3 w-full">
                            <button onClick={() => setConfirmDialog(null)} className={`flex-1 py-2 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-300 rounded-md text-xs ${txtClass('font-bold')}`}>{t.cancel}</button>
                            <button onClick={confirmDialog.onConfirm} className={`flex-1 py-2 rounded-md text-xs text-white ${txtClass('font-bold')} ${confirmDialog.isDestructive ? 'bg-red-600 hover:bg-red-500' : 'bg-cyan-600 hover:bg-cyan-500'}`}>{confirmDialog.confirmText}</button>
                        </div>
                    </div>
                </div>
            </div>
        )}

        {/* Authentication Modal */}
        {showAuthModal && (
          <div className="absolute inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in">
             <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-xl shadow-2xl w-full max-w-sm p-8 relative overflow-hidden">
                <div className="flex flex-col items-center text-center">
                   <div className="w-12 h-12 bg-indigo-500/10 text-indigo-500 rounded-full flex items-center justify-center mb-4">
                      <KeyIcon />
                   </div>
                   <h3 className={`text-lg text-zinc-900 dark:text-white mb-2 ${txtClass('font-bold')}`}>{t.auth_title}</h3>
                   <p className={`text-xs text-zinc-500 dark:text-zinc-400 mb-6 px-4 ${txtClass()}`}>{t.auth_desc}</p>
                   
                   <div className="w-full relative mb-6">
                      <input 
                        type="password" 
                        value={authInput}
                        onChange={e => { setAuthInput(e.target.value); setAuthError(false); }}
                        onKeyDown={e => e.key === 'Enter' && handleUnlock()}
                        placeholder={t.password_placeholder}
                        autoFocus
                        className={`w-full bg-zinc-50 dark:bg-zinc-950 border rounded-md px-4 py-3 text-center text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/50 transition-all ${authError ? 'border-red-500 ring-2 ring-red-500/20' : 'border-zinc-200 dark:border-white/10'}`}
                      />
                      {authError && <div className="absolute -bottom-5 left-0 w-full text-[10px] text-red-500 animate-pulse">{t.wrong_password}</div>}
                   </div>

                   <div className="flex gap-3 w-full">
                      <button onClick={() => { setShowAuthModal(false); setAuthError(false); }} className={`flex-1 py-2.5 bg-transparent border border-zinc-200 dark:border-white/10 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 rounded-md text-xs transition-all ${txtClass()}`}>{t.cancel}</button>
                      <button onClick={handleUnlock} className={`flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-md text-xs shadow-lg shadow-indigo-500/20 transition-all ${txtClass('font-bold')}`}>{t.unlock}</button>
                   </div>
                </div>
             </div>
          </div>
        )}
    </div>
  );
};