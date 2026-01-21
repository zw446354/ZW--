
import React, { useState, useRef, useCallback, useEffect } from 'react';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { UploadIcon, DownloadIcon, TrashIcon, TableSplitIcon, TableMergeIcon, TableCleanIcon, TableUnmergeIcon, ExcelFileIcon, CheckIcon } from './Icons';
import { TRANSLATIONS } from '../locales';
import { Language } from '../types';

type ExcelTool = 'split' | 'merge' | 'clean' | 'unmerge_fill';
type ExportFormat = 'xlsx' | 'csv';

interface UploadedFile {
  id: string;
  file: File;
  name: string;
  size: number;
}

interface ColumnStat {
    header: string;
    type: 'type_text' | 'type_number' | 'type_date' | 'type_mixed';
    outliers: number;
}

interface AnalysisResult {
  totalRows: number;
  totalColumns: number;
  duplicateCount: number;
  uniqueCount: number;
  columns: string[];
  hasHeaderMismatch?: boolean;
  columnStats: ColumnStat[];
}

interface PreviewData {
    headers: string[];
    rows: any[][];
}

interface ExcelProcessorProps {
  lang: Language;
}

export const ExcelProcessor: React.FC<ExcelProcessorProps> = ({ lang }) => {
  const [activeTool, setActiveTool] = useState<ExcelTool>('split');
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  
  // Shared Options (Available across Merge, Clean, Fill)
  const [optRemoveEmpty, setOptRemoveEmpty] = useState(true);
  const [optRemoveDuplicates, setOptRemoveDuplicates] = useState(false);
  const [optConvertNumbers, setOptConvertNumbers] = useState(false);
  const [optConvertDates, setOptConvertDates] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('xlsx');

  // Split Specific Config
  const [splitMode, setSplitMode] = useState<'rows' | 'column'>('rows');
  const [splitRows, setSplitRows] = useState(500);
  const [splitColumn, setSplitColumn] = useState<string>('');
  const [splitIncludeHeader, setSplitIncludeHeader] = useState(true);

  // Merge Specific Config
  const [mergeSmartAlign, setMergeSmartAlign] = useState(false);

  // Clean Specific Config
  const [optTrimWhitespace, setOptTrimWhitespace] = useState(true);

  // Fill Specific Config
  const [unmergeFillAll, setUnmergeFillAll] = useState(false);

  // Analysis Data
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  // Internal
  const activeAnalysisId = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const t = TRANSLATIONS[lang].excel;
  const isEn = lang === 'en';
  const txtClass = (base: string = '') => isEn ? `${base} font-bold font-mono uppercase tracking-wider` : `${base} font-normal`;

  // Reset state when tool changes
  useEffect(() => {
    setFiles([]);
    setAnalysis(null);
    setPreviewData(null);
    setSplitColumn('');
    setProgress(0);
  }, [activeTool]);

  // --- Core Data Processing Logic ---

  // 1. Sanitize & Normalize Cell Data (Zero-width chars, Trimming)
  const sanitizeCell = (val: any): any => {
      if (typeof val === 'string') {
          let clean = val.replace(/[\u200B-\u200D\uFEFF]/g, '');
          if (optTrimWhitespace) {
              clean = clean.trim();
          }
          return clean;
      }
      return val;
  };

  // 2. Type Conversion (Number/Date)
  const convertCellType = (val: any): any => {
      if (typeof val !== 'string') return val;
      const trimmed = val; 
      if (optConvertNumbers) {
           if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
               const num = parseFloat(trimmed);
               if (!isNaN(num)) return num;
           }
      }
      if (optConvertDates) {
          if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(trimmed)) {
               const date = new Date(trimmed);
               if (!isNaN(date.getTime())) return date;
          }
      }
      return trimmed;
  };

  // 3. Row Validity Check (Empty Rows)
  const isRowEmpty = (row: any[]): boolean => {
      if (!row || row.length === 0) return true;
      return row.every(cell => {
          if (cell === null || cell === undefined) return true;
          if (typeof cell === 'string' && cell.trim() === '') return true;
          return false;
      });
  };

  // Auto-Analyze
  useEffect(() => {
    const currentAnalysisId = ++activeAnalysisId.current;

    const runAnalysis = async () => {
      if (files.length === 0) {
        setAnalysis(null);
        setPreviewData(null);
        return;
      }

      setIsAnalyzing(true);
      setAnalysis(null);
      setPreviewData(null);

      try {
        let totalRows = 0;
        let allHashes = new Set<string>();
        let duplicateCount = 0;
        let columns: string[] = [];
        let masterHeadersStr = "";
        let hasHeaderMismatch = false;
        
        // Data Analysis Accumulators
        let columnValues: any[][] = []; // [colIndex][samples]

        for (let i = 0; i < files.length; i++) {
          if (activeAnalysisId.current !== currentAnalysisId) return;

          const data = await files[i].file.arrayBuffer();
          // Use cellDates to better detect date types
          const workbook = XLSX.read(data, { type: 'array', cellDates: true });
          
          const sheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[sheetName];
          const jsonData = XLSX.utils.sheet_to_json<any[]>(worksheet, { header: 1 });

          if (jsonData.length > 0) {
            const currentHeaders = jsonData[0] as string[];
            const currentHeadersStr = JSON.stringify(currentHeaders);

            if (i === 0) {
               columns = currentHeaders;
               masterHeadersStr = currentHeadersStr;
               setPreviewData({ headers: currentHeaders, rows: jsonData.slice(1, 11) });
               columnValues = Array(columns.length).fill(null).map(() => []);
            } else if (currentHeadersStr !== masterHeadersStr) {
               hasHeaderMismatch = true;
            }
            
            const rows = jsonData.slice(1);
            totalRows += rows.length;
            
            rows.forEach(row => {
              const hash = JSON.stringify(row);
              if (allHashes.has(hash)) duplicateCount++;
              else allHashes.add(hash);

              // Sampling for column analysis (Limit to 2000 samples per column to avoid OOM)
              row.forEach((cell, colIdx) => {
                  if (colIdx < columnValues.length && columnValues[colIdx].length < 2000) {
                      columnValues[colIdx].push(cell);
                  }
              });
            });
          }
        }

        if (activeAnalysisId.current !== currentAnalysisId) return;

        // Perform Column Type & Outlier Detection
        const columnStats: ColumnStat[] = columns.map((colName, idx) => {
            const values = columnValues[idx] || [];
            let numCount = 0;
            let dateCount = 0;
            let textCount = 0;
            const nums: number[] = [];

            values.forEach(v => {
                if (typeof v === 'number') {
                    numCount++;
                    nums.push(v);
                } else if (v instanceof Date) {
                    dateCount++;
                } else if (typeof v === 'string') {
                    // Try parsing as number if simplistic
                    if (v.trim() !== '' && !isNaN(parseFloat(v)) && isFinite(Number(v))) {
                        numCount++;
                        nums.push(parseFloat(v));
                    } else {
                        textCount++;
                    }
                }
            });

            let type: ColumnStat['type'] = 'type_mixed';
            const total = values.length;
            if (total > 0) {
                if (numCount / total > 0.85) type = 'type_number';
                else if (dateCount / total > 0.85) type = 'type_date';
                else if (textCount / total > 0.85) type = 'type_text';
            }

            let outliers = 0;
            if (type === 'type_number' && nums.length > 4) {
                nums.sort((a,b) => a - b);
                const q1 = nums[Math.floor(nums.length * 0.25)];
                const q3 = nums[Math.floor(nums.length * 0.75)];
                const iqr = q3 - q1;
                // Standard 1.5 IQR rule
                const lower = q1 - 1.5 * iqr;
                const upper = q3 + 1.5 * iqr;
                outliers = nums.filter(n => n < lower || n > upper).length;
            }

            return { header: colName, type, outliers };
        });

        setAnalysis({
          totalRows,
          totalColumns: columns.length,
          duplicateCount,
          uniqueCount: totalRows - duplicateCount,
          columns,
          hasHeaderMismatch,
          columnStats
        });
        
        if (activeTool === 'merge') setMergeSmartAlign(hasHeaderMismatch);
        if (columns.length > 0) setSplitColumn(prev => prev || columns[0]);

      } catch (err) { console.error(err); } finally {
        if (activeAnalysisId.current === currentAnalysisId) setIsAnalyzing(false);
      }
    };
    runAnalysis();
  }, [files, activeTool]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const newFiles = Array.from(e.target.files).map((f: File) => ({
        id: Math.random().toString(36).substr(2, 9),
        file: f,
        name: f.name,
        size: f.size
      }));
      if (activeTool !== 'merge') setFiles([newFiles[0]]);
      else setFiles(prev => [...prev, ...newFiles]);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeFile = (id: string) => setFiles(prev => prev.filter(f => f.id !== id));

  const saveWorkbook = (wb: XLSX.WorkBook, filenameBase: string) => {
      const ext = exportFormat;
      const filename = `${filenameBase}.${ext}`;
      if (ext === 'csv') XLSX.writeFile(wb, filename, { bookType: 'csv' });
      else XLSX.writeFile(wb, filename, { bookType: 'xlsx' });
  };

  const processSplit = async () => {
    if (files.length === 0) return;
    setIsProcessing(true); setProgress(10);
    try {
      const file = files[0].file;
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data);
      const worksheet = workbook.Sheets[workbook.SheetNames[0]];
      const jsonData = XLSX.utils.sheet_to_json<any[]>(worksheet, { header: 1 });
      if (jsonData.length === 0) throw new Error("Empty Table");
      
      const header = jsonData[0]; 
      const rows = jsonData.slice(1);
      const zip = new JSZip();
      const ext = exportFormat;

      if (splitMode === 'rows') {
          const totalChunks = Math.ceil(rows.length / splitRows);
          for (let i = 0; i < totalChunks; i++) {
            const chunk = rows.slice(i * splitRows, (i + 1) * splitRows);
            const newSheetData = splitIncludeHeader ? [header, ...chunk] : chunk;
            const newSheet = XLSX.utils.aoa_to_sheet(newSheetData);
            const newWb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(newWb, newSheet, "Sheet1");
            const fileData = XLSX.write(newWb, { bookType: ext, type: 'array' });
            zip.file(`${file.name.replace(/\.[^/.]+$/, "")}_part${i + 1}.${ext}`, fileData);
            setProgress(10 + Math.round(((i + 1) / totalChunks) * 80));
          }
      } else {
          const colIndex = (header as string[]).indexOf(splitColumn);
          if (colIndex === -1) throw new Error("Column not found");
          const groups = new Map<string, any[]>();
          rows.forEach(row => {
              const key = String(row[colIndex] || "Unknown");
              if (!groups.has(key)) groups.set(key, []);
              groups.get(key)?.push(row);
          });
          let processed = 0;
          groups.forEach((groupRows, key) => {
              const safeKey = key.replace(/[\\/:*?"<>|]/g, "_");
              const newSheetData = splitIncludeHeader ? [header, ...groupRows] : groupRows;
              const newSheet = XLSX.utils.aoa_to_sheet(newSheetData);
              const newWb = XLSX.utils.book_new();
              XLSX.utils.book_append_sheet(newWb, newSheet, "Sheet1");
              const fileData = XLSX.write(newWb, { bookType: ext, type: 'array' });
              zip.file(`${safeKey}.${ext}`, fileData);
              processed++;
              setProgress(10 + Math.round((processed / groups.size) * 80));
          });
      }

      const content = await zip.generateAsync({ type: "blob" });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(content);
      link.download = `Split_${file.name.replace(/\.[^/.]+$/, "")}.zip`;
      document.body.appendChild(link); link.click(); document.body.removeChild(link);
    } catch (err: any) { alert("Error: " + err.message); } finally { setIsProcessing(false); setProgress(0); }
  };

  const processMerge = async () => {
    if (files.length < 2) { alert("At least 2 files required"); return; }
    setIsProcessing(true);
    try {
      let finalObjects: any[] = []; 
      const seenHashes = new Set<string>();
      let masterHeaders: string[] = [];

      for (let i = 0; i < files.length; i++) {
        const data = await files[i].file.arrayBuffer();
        const workbook = XLSX.read(data);
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        let rows = XLSX.utils.sheet_to_json<any>(worksheet, { header: 1 });
        
        if (rows.length > 0) {
            let headers = rows[0] as string[];
            headers = headers.map(h => String(sanitizeCell(h)));

            if (i === 0) masterHeaders = headers;

            const body = rows.slice(1);
            
            for (const rowArr of body) {
                let processedRowObj: any = {};
                let isValidRow = false;

                if (mergeSmartAlign) {
                   headers.forEach((h, idx) => {
                       const val = rowArr[idx];
                       if (val !== undefined && val !== null) processedRowObj[h] = val;
                   });
                } else {
                   masterHeaders.forEach((h, idx) => {
                       const val = rowArr[idx];
                       if (val !== undefined && val !== null) processedRowObj[h] = val;
                   });
                }

                Object.keys(processedRowObj).forEach(key => {
                    let val = processedRowObj[key];
                    val = sanitizeCell(val);
                    val = convertCellType(val);
                    processedRowObj[key] = val;
                    if (val !== "" && val !== null && val !== undefined) isValidRow = true;
                });

                if (optRemoveEmpty && !isValidRow) continue;
                if (optRemoveDuplicates) {
                    const hash = JSON.stringify(processedRowObj);
                    if (seenHashes.has(hash)) continue;
                    seenHashes.add(hash);
                }
                finalObjects.push(processedRowObj);
            }
        }
        setProgress(Math.round(((i + 1) / files.length) * 90));
      }

      let finalHeaders = masterHeaders;
      if (mergeSmartAlign) {
          const allKeys = new Set<string>();
          finalObjects.forEach(o => Object.keys(o).forEach(k => allKeys.add(k)));
          finalHeaders = Array.from(new Set([...masterHeaders, ...Array.from(allKeys)]));
      }

      const newSheet = XLSX.utils.json_to_sheet(finalObjects, { header: finalHeaders });
      const newWb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(newWb, newSheet, "Merged");
      saveWorkbook(newWb, `Merged_Result_${Date.now()}`);

    } catch (err: any) { alert("Merge Failed: " + err.message); } finally { setIsProcessing(false); setProgress(0); }
  };

  const processCleanOrFill = async (mode: 'clean' | 'fill') => {
    if (files.length === 0) return;
    setIsProcessing(true);
    try {
      const file = files[0].file;
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data);
      const worksheet = workbook.Sheets[workbook.SheetNames[0]];
      
      if (mode === 'fill' && worksheet['!merges']) {
          worksheet['!merges'].forEach(merge => {
              const masterAddr = XLSX.utils.encode_cell({c: merge.s.c, r: merge.s.r});
              const masterCell = worksheet[masterAddr];
              if (masterCell) {
                  for (let r = merge.s.r; r <= merge.e.r; ++r) {
                      for (let c = merge.s.c; c <= merge.e.c; ++c) {
                          const addr = XLSX.utils.encode_cell({c, r});
                          if (r === merge.s.r && c === merge.s.c) continue;
                          worksheet[addr] = { ...masterCell };
                      }
                  }
              }
          });
          delete worksheet['!merges'];
      }

      let jsonData = XLSX.utils.sheet_to_json<any[]>(worksheet, { header: 1 });
      const headers = jsonData[0];
      let rows = jsonData.slice(1);
      let processedRows: any[][] = [];
      const seen = new Set();

      if (mode === 'fill' && unmergeFillAll) {
         for (let r = 0; r < rows.length; r++) {
             for (let c = 0; c < rows[r].length; c++) {
                 const cell = rows[r][c];
                 const isCellEmpty = cell === undefined || cell === null || (typeof cell === 'string' && cell.trim() === '');
                 
                 if (isCellEmpty && r > 0) {
                     rows[r][c] = rows[r-1][c];
                 }
             }
         }
      }

      for (let r = 0; r < rows.length; r++) {
          let row = rows[r];
          row = row.map(cell => {
              let val = sanitizeCell(cell);
              val = convertCellType(val);
              return val;
          });
          if (optRemoveEmpty && isRowEmpty(row)) continue;
          if (optRemoveDuplicates) {
              const hash = JSON.stringify(row);
              if (seen.has(hash)) continue;
              seen.add(hash);
          }
          processedRows.push(row);
      }

      const newSheet = XLSX.utils.aoa_to_sheet([headers, ...processedRows]);
      const newWb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(newWb, newSheet, "Result");
      saveWorkbook(newWb, `${mode === 'fill' ? 'Filled' : 'Cleaned'}_${file.name.replace(/\.[^/.]+$/, "")}`);

    } catch (err: any) { alert("Failed: " + err.message); } finally { setIsProcessing(false); }
  };

  const handleProcess = () => {
    if (activeTool === 'split') processSplit();
    else if (activeTool === 'merge') processMerge();
    else if (activeTool === 'clean') processCleanOrFill('clean');
    else if (activeTool === 'unmerge_fill') processCleanOrFill('fill');
  };

  const renderCommonOptions = () => (
      <div className="space-y-3 pt-2 border-t border-zinc-200 dark:border-white/5">
          <span className={`text-xs text-zinc-500 uppercase tracking-wider ${txtClass('font-bold')}`}>{t.common_opts}</span>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={optRemoveEmpty} onChange={e => setOptRemoveEmpty(e.target.checked)} className="w-3.5 h-3.5 accent-cyan-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                <span className={`text-[12px] lg:text-sm text-zinc-600 dark:text-zinc-400 ${txtClass()}`}>{t.remove_empty}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={optRemoveDuplicates} onChange={e => setOptRemoveDuplicates(e.target.checked)} className="w-3.5 h-3.5 accent-cyan-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                <span className={`text-[12px] lg:text-sm text-zinc-600 dark:text-zinc-400 ${txtClass()}`}>{t.remove_dup}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={optConvertNumbers} onChange={e => setOptConvertNumbers(e.target.checked)} className="w-3.5 h-3.5 accent-cyan-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                <span className={`text-[12px] lg:text-sm text-zinc-600 dark:text-zinc-400 ${txtClass()}`}>{t.convert_num}</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={optConvertDates} onChange={e => setOptConvertDates(e.target.checked)} className="w-3.5 h-3.5 accent-cyan-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                <span className={`text-[12px] lg:text-sm text-zinc-600 dark:text-zinc-400 ${txtClass()}`}>{t.convert_date}</span>
            </label>
          </div>
      </div>
  );

  const renderExportOptions = () => (
      <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-white/5">
          <span className={`text-[10px] lg:text-xs text-zinc-500 uppercase tracking-wider ${txtClass('font-bold')}`}>{t.export_format}</span>
          <select value={exportFormat} onChange={(e) => setExportFormat(e.target.value as ExportFormat)} className={`w-full text-xs lg:text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-sm px-2 py-1.5 lg:py-2 focus:border-cyan-500/50 text-zinc-800 dark:text-zinc-300 outline-none ${txtClass()}`}>
              <option value="xlsx">Excel (.xlsx)</option>
              <option value="csv">CSV (.csv)</option>
          </select>
      </div>
  );

  return (
    <div className="flex flex-col lg:flex-row h-full w-full gap-3 lg:gap-4 max-w-[1800px] mx-auto animate-in fade-in max-h-full">
        {/* Left Column: Tools Panel - Mobile: Top (order 1), Desktop: Left (order 1) */}
        <div className="w-full lg:w-80 shrink-0 flex flex-col gap-4 order-1">
           <div className="glass-panel p-3 lg:p-4 rounded-lg flex-1 flex flex-col gap-4 overflow-y-auto custom-scrollbar max-h-[40vh] lg:max-h-full">
              <div className="flex items-center gap-2 border-b border-zinc-200 dark:border-white/5 pb-2">
                  <div className="w-1 h-3 bg-emerald-500 rounded-sm"></div>
                  <h3 className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 uppercase tracking-widest ${txtClass('font-bold')}`}>{t.tools_title}</h3>
              </div>
              
              <div className="flex flex-col gap-1.5">
                 {[
                   { id: 'split', icon: <TableSplitIcon />, title: t.split, desc: t.split_desc },
                   { id: 'merge', icon: <TableMergeIcon />, title: t.merge, desc: t.merge_desc },
                   { id: 'clean', icon: <TableCleanIcon />, title: t.clean, desc: t.clean_desc },
                   { id: 'unmerge_fill', icon: <TableUnmergeIcon />, title: t.fill, desc: t.fill_desc },
                 ].map(tool => (
                   <button 
                     key={tool.id}
                     onClick={() => { setActiveTool(tool.id as ExcelTool); setFiles([]); }} 
                     className={`flex items-center gap-3 p-2.5 lg:p-3 rounded-md border text-left transition-all group ${activeTool === tool.id ? 'bg-zinc-100 dark:bg-zinc-850 border-cyan-500/50 shadow-sm' : 'bg-transparent border-transparent hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:border-zinc-200 dark:hover:border-white/5'}`}
                   >
                        <div className={`p-2 rounded-sm ${activeTool === tool.id ? 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400' : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-600 group-hover:text-zinc-800 dark:group-hover:text-zinc-400'}`}>{tool.icon}</div>
                        <div>
                            <div className={`text-[12px] lg:text-sm ${txtClass('font-bold')} ${activeTool === tool.id ? 'text-zinc-900 dark:text-zinc-200' : 'text-zinc-500 dark:text-zinc-500 group-hover:text-zinc-800 dark:group-hover:text-zinc-300'}`}>{tool.title}</div>
                            <div className={`text-[10px] lg:text-xs text-zinc-400 dark:text-zinc-600 ${txtClass()}`}>{tool.desc}</div>
                        </div>
                   </button>
                 ))}
              </div>

              {/* Dynamic Settings Module */}
              <div className="flex-1 bg-zinc-50 dark:bg-zinc-950/30 rounded-md border border-zinc-200 dark:border-white/5 p-3 relative overflow-hidden">
                 <div className="relative z-10 space-y-3">
                     <span className={`text-[12px] lg:text-sm text-zinc-500 uppercase tracking-wider block border-b border-zinc-200 dark:border-white/5 pb-1 ${txtClass('font-bold')}`}>{t.config}</span>
                     
                     {/* 1. Tool Specific Settings */}
                     {activeTool === 'split' && (
                          <div className="space-y-3">
                              <div className="flex p-1 bg-white dark:bg-zinc-900 rounded-md border border-zinc-200 dark:border-white/10">
                                <button onClick={() => setSplitMode('rows')} className={`flex-1 py-1.5 text-xs rounded-sm transition-all ${splitMode === 'rows' ? 'bg-zinc-100 dark:bg-zinc-800 text-cyan-600 dark:text-cyan-400 font-bold' : 'text-zinc-500'}`}>{t.split_mode_rows}</button>
                                <button onClick={() => setSplitMode('column')} className={`flex-1 py-1.5 text-xs rounded-sm transition-all ${splitMode === 'column' ? 'bg-zinc-100 dark:bg-zinc-800 text-cyan-600 dark:text-cyan-400 font-bold' : 'text-zinc-500'}`}>{t.split_mode_col}</button>
                              </div>
                              {splitMode === 'rows' ? (
                                <div>
                                   <label className={`text-[12px] lg:text-sm text-zinc-500 mb-1.5 block ${txtClass()}`}>{t.max_rows}</label>
                                   <input type="number" value={splitRows} onChange={e => setSplitRows(Number(e.target.value))} className={`w-full text-xs lg:text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-sm px-2 py-1.5 focus:border-cyan-500/50 text-cyan-600 dark:text-cyan-400 outline-none ${txtClass()}`}/>
                                </div>
                              ) : (
                                <div>
                                   <label className={`text-[12px] lg:text-sm text-zinc-500 mb-1.5 block ${txtClass()}`}>{t.select_col}</label>
                                   <select value={splitColumn} onChange={e => setSplitColumn(e.target.value)} disabled={!analysis || analysis.columns.length === 0} className={`w-full text-xs lg:text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-white/10 rounded-sm px-2 py-1.5 focus:border-cyan-500/50 text-zinc-800 dark:text-zinc-300 outline-none ${txtClass()}`}>
                                      <option value="">{analysis ? (analysis.columns.length > 0 ? t.select_col_default : t.no_columns) : t.analysis_required}</option>
                                      {analysis?.columns.map(col => <option key={col} value={col}>{col}</option>)}
                                   </select>
                                </div>
                              )}
                              <label className="flex items-center gap-2 cursor-pointer">
                                 <input type="checkbox" checked={splitIncludeHeader} onChange={e => setSplitIncludeHeader(e.target.checked)} className="w-3.5 h-3.5 accent-cyan-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                                 <span className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 ${txtClass()}`}>{t.keep_header}</span>
                              </label>
                          </div>
                      )}

                      {activeTool === 'merge' && (
                          <div className="space-y-3">
                              {analysis?.hasHeaderMismatch ? (
                                  <div className={`text-[10px] lg:text-xs leading-relaxed p-2 rounded-md border bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-900/30 dark:border-amber-500/30 dark:text-amber-400 ${txtClass()}`}>
                                      <div className="flex items-center gap-1 mb-1 font-bold"><span className="text-sm">⚠️</span> {t.header_mismatch}</div>
                                      <p className="opacity-90">{t.header_mismatch_desc}</p>
                                  </div>
                              ) : null}

                              <div className={`border rounded-md p-2 transition-colors ${mergeSmartAlign ? 'bg-cyan-50 dark:bg-cyan-900/10 border-cyan-200 dark:border-cyan-800' : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-white/10'}`}>
                                  <label className="flex items-start gap-2 cursor-pointer">
                                     <div className={`mt-0.5 w-4 h-4 rounded-sm border flex items-center justify-center transition-all ${mergeSmartAlign ? 'bg-cyan-500 border-cyan-500 text-white' : 'border-zinc-300 dark:border-zinc-600 bg-white dark:bg-black'}`}>
                                        {mergeSmartAlign && <CheckIcon />}
                                     </div>
                                     <input type="checkbox" checked={mergeSmartAlign} onChange={e => setMergeSmartAlign(e.target.checked)} className="hidden"/>
                                     <div>
                                         <span className={`text-[12px] lg:text-sm block mb-0.5 transition-colors ${mergeSmartAlign ? 'text-cyan-700 dark:text-cyan-300' : 'text-zinc-800 dark:text-zinc-200'} ${txtClass('font-bold')}`}>{t.smart_align}</span>
                                         <span className={`text-[10px] block leading-tight ${mergeSmartAlign ? 'text-cyan-600/70 dark:text-cyan-400/70' : 'text-zinc-500 dark:text-zinc-400'} ${txtClass()}`}>{t.smart_align_hint}</span>
                                     </div>
                                  </label>
                              </div>
                          </div>
                      )}

                      {activeTool === 'clean' && (
                          <div className="space-y-2">
                              <label className="flex items-center gap-2 cursor-pointer p-2 bg-white dark:bg-zinc-900/50 rounded-sm border border-zinc-200 dark:border-white/5">
                                 <input type="checkbox" checked={optTrimWhitespace} onChange={e => setOptTrimWhitespace(e.target.checked)} className="w-3.5 h-3.5 accent-cyan-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                                 <span className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 ${txtClass()}`}>{t.trim_whitespace}</span>
                              </label>
                              <p className={`text-[10px] lg:text-xs text-zinc-500 dark:text-zinc-600 ${txtClass()}`}>{t.trim_hint}</p>
                          </div>
                      )}

                      {activeTool === 'unmerge_fill' && (
                          <div className="space-y-2">
                              <label className="flex items-center gap-2 cursor-pointer p-2 bg-white dark:bg-zinc-900/50 rounded-sm border border-zinc-200 dark:border-white/5">
                                 <input type="checkbox" checked={unmergeFillAll} onChange={e => setUnmergeFillAll(e.target.checked)} className="w-3.5 h-3.5 accent-cyan-500 bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-700 rounded-sm"/>
                                 <span className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 ${txtClass()}`}>{t.fill_all}</span>
                              </label>
                              <p className={`text-[10px] lg:text-xs text-zinc-500 dark:text-zinc-600 ${txtClass()}`}>{t.fill_hint}</p>
                          </div>
                      )}
                      
                      {(activeTool === 'merge' || activeTool === 'clean' || activeTool === 'unmerge_fill') && renderCommonOptions()}
                      {renderExportOptions()}
                 </div>
              </div>
           </div>
        </div>

        {/* Right Column: Dropzone & Output - Mobile: Bottom (order 2), Desktop: Right (order 2) */}
        <div className="flex-1 flex flex-col gap-3 lg:gap-4 min-h-0 min-w-0 order-2">
             {/* Dropzone with Hover Fix */}
             <div className="flex-1 glass-panel rounded-lg p-4 lg:p-6 flex flex-col relative border-dashed border-2 border-zinc-300 dark:border-white/5 hover:border-cyan-500/50 hover:bg-zinc-50 dark:hover:bg-zinc-900/50 dark:hover:border-cyan-500/30 transition-all group overflow-hidden min-h-[300px]">
                 <input 
                     type="file" 
                     ref={fileInputRef} 
                     onChange={handleFileChange} 
                     className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10" 
                     accept=".xlsx, .xls, .csv, .txt" 
                     multiple={activeTool === 'merge'}
                  />
                  
                  {files.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center space-y-4 pointer-events-none group-hover:scale-105 transition-transform duration-300">
                          <div className="w-16 h-16 lg:w-20 lg:h-20 bg-zinc-100 dark:bg-zinc-800/80 rounded-2xl border border-zinc-200 dark:border-zinc-800 flex items-center justify-center mx-auto text-emerald-500 shadow-xl shadow-emerald-500/10 dark:shadow-emerald-900/20">
                              <ExcelFileIcon />
                          </div>
                          <div>
                              <h3 className={`text-sm lg:text-base text-zinc-800 dark:text-white tracking-widest ${txtClass('font-bold')}`}>{t.drop_hint_1}</h3>
                              <p className={`text-[10px] lg:text-xs text-zinc-500 mt-2 ${txtClass()}`}>{t.drop_hint_2}</p>
                          </div>
                      </div>
                  ) : (
                      <div className="w-full h-full flex flex-col pointer-events-auto z-20">
                          <div className="flex justify-between items-end border-b border-zinc-200 dark:border-white/10 pb-2 mb-2 shrink-0">
                             <span className={`text-[12px] lg:text-sm text-zinc-500 dark:text-zinc-400 ${txtClass('font-bold')}`}>{t.queue} ({files.length})</span>
                             <div className="flex gap-2">
                                <button onClick={() => setFiles([])} className="text-[10px] lg:text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 relative z-30">CLEAR ALL</button>
                                <span className={`text-[12px] lg:text-sm text-emerald-500 dark:text-emerald-400 animate-pulse ${txtClass('font-bold')}`}>{t.ready}</span>
                             </div>
                          </div>
                          
                          {/* File List (Restricted Height + Dynamic Grid) */}
                          <div className="max-h-36 lg:max-h-48 overflow-y-auto min-h-0 shrink-0 mb-3 border-b border-zinc-100 dark:border-white/5 pb-2 pr-1 custom-scrollbar">
                            <div className={`grid gap-2 ${files.length >= 5 ? 'grid-cols-3' : files.length > 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                                {files.map(f => (
                                <div key={f.id} className="bg-white dark:bg-zinc-850 p-2 rounded-md border border-zinc-200 dark:border-white/5 flex items-center justify-between animate-in slide-in-from-bottom-2 shadow-sm">
                                    <div className="flex items-center gap-3 overflow-hidden">
                                        <div className="w-6 h-6 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-sm flex items-center justify-center shrink-0 border border-emerald-500/20"><ExcelFileIcon /></div>
                                        <div className="min-w-0">
                                            <p className={`text-[11px] lg:text-xs text-zinc-700 dark:text-zinc-300 truncate ${txtClass('font-bold')}`}>{f.name}</p>
                                            <p className={`text-[9px] lg:text-[10px] text-zinc-500 dark:text-zinc-600 ${txtClass()}`}>{(f.size / 1024).toFixed(1)} KB</p>
                                        </div>
                                    </div>
                                    <button onClick={(e) => {e.preventDefault(); e.stopPropagation(); removeFile(f.id);}} className="p-1 text-zinc-400 hover:text-red-500 transition-colors z-30 relative"><TrashIcon /></button>
                                </div>
                                ))}
                            </div>
                          </div>

                          {/* Preview Section */}
                          <div className="flex-1 min-h-[150px] flex flex-col border border-zinc-200 dark:border-white/5 rounded-md bg-zinc-50 dark:bg-zinc-900/50 overflow-hidden shadow-inner">
                             <div className="px-3 py-1.5 bg-zinc-100 dark:bg-zinc-800 border-b border-zinc-200 dark:border-white/5 text-[10px] lg:text-xs text-zinc-500 uppercase font-bold tracking-wider shrink-0">
                                {t.preview_title}
                             </div>
                             <div className="flex-1 overflow-auto bg-white dark:bg-zinc-900 scrollbar-thin w-full">
                                 {previewData ? (
                                     <table className="min-w-full text-left border-collapse">
                                         <thead>
                                             <tr>
                                                 {previewData.headers.map((h, i) => (
                                                     <th key={i} className="sticky top-0 bg-zinc-100 dark:bg-zinc-800 text-[10px] lg:text-xs text-zinc-600 dark:text-zinc-400 font-bold p-2 border-b border-r border-zinc-200 dark:border-white/10 whitespace-nowrap last:border-r-0 z-10 shadow-sm">
                                                         {h}
                                                     </th>
                                                 ))}
                                             </tr>
                                         </thead>
                                         <tbody>
                                             {previewData.rows.map((row, rIdx) => (
                                                 <tr key={rIdx} className="border-b border-zinc-200 dark:border-white/5 last:border-b-0 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors">
                                                     {previewData.headers.map((h, cIdx) => (
                                                         <td key={cIdx} className="p-2 text-[10px] lg:text-xs text-zinc-700 dark:text-zinc-300 border-r border-zinc-200 dark:border-white/5 whitespace-nowrap last:border-r-0">
                                                             {row[cIdx] !== undefined ? String(row[cIdx]) : ''}
                                                         </td>
                                                     ))}
                                                 </tr>
                                             ))}
                                         </tbody>
                                     </table>
                                 ) : (
                                     <div className="flex h-full items-center justify-center text-zinc-400 text-[10px] lg:text-xs italic">
                                         {isAnalyzing ? t.analyzing : t.no_preview}
                                     </div>
                                 )}
                             </div>
                          </div>

                          {/* Compact Analysis Section (Statistics Only) */}
                          {(activeTool === 'merge' || activeTool === 'split') && (
                              <div className="mt-2 pt-2 border-t border-zinc-200 dark:border-white/10 shrink-0 space-y-2">
                                  {isAnalyzing ? (
                                      <div className="w-full py-2 flex items-center justify-center text-zinc-500 gap-2">
                                          <div className="w-3 h-3 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
                                          <div className="text-[10px] lg:text-xs font-bold uppercase">{t.analyzing}</div>
                                      </div>
                                  ) : analysis ? (
                                    <>
                                      <div className="bg-zinc-50 dark:bg-zinc-900/80 rounded-md p-2 border border-zinc-200 dark:border-white/5 grid grid-cols-4 gap-2 items-center">
                                          <div className="text-center border-r border-zinc-200 dark:border-white/5">
                                              <div className="text-lg lg:text-xl font-bold text-zinc-700 dark:text-zinc-200">{analysis.totalRows}</div>
                                              <div className="text-[9px] lg:text-[10px] text-zinc-400 uppercase tracking-wider">{t.stats_rows}</div>
                                          </div>
                                          <div className="text-center border-r border-zinc-200 dark:border-white/5">
                                              <div className="text-lg lg:text-xl font-bold text-zinc-700 dark:text-zinc-200">{analysis.totalColumns}</div>
                                              <div className="text-[9px] lg:text-[10px] text-zinc-400 uppercase tracking-wider">{t.stats_cols}</div>
                                          </div>
                                          <div className="text-center border-r border-zinc-200 dark:border-white/5">
                                              <div className={`text-lg lg:text-xl font-bold ${analysis.duplicateCount > 0 ? 'text-orange-500' : 'text-emerald-500'}`}>{analysis.duplicateCount}</div>
                                              <div className="text-[9px] lg:text-[10px] text-zinc-400 uppercase tracking-wider">{t.stats_dups}</div>
                                          </div>
                                          <div className="text-center">
                                              <div className="text-lg lg:text-xl font-bold text-cyan-600 dark:text-cyan-400">{analysis.uniqueCount}</div>
                                              <div className="text-[9px] lg:text-[10px] text-zinc-400 uppercase tracking-wider">{t.stats_unique}</div>
                                          </div>
                                      </div>
                                      
                                      {/* Detailed Column Analysis Table REMOVED here as requested */}
                                    </>
                                  ) : null}
                              </div>
                          )}
                      </div>
                  )}
             </div>

             <div className="h-14 lg:h-16 shrink-0 glass-panel rounded-lg px-4 flex items-center justify-between">
                 <div className="flex flex-col justify-center">
                     <span className={`text-[10px] lg:text-xs text-zinc-500 uppercase ${txtClass('font-bold')}`}>{t.status}</span>
                     <span className={`text-xs lg:text-sm ${isProcessing ? 'text-cyan-600 dark:text-cyan-400 animate-pulse' : 'text-zinc-700 dark:text-zinc-300'} ${txtClass('font-bold')}`}>
                        {isProcessing ? `${t.status_processing} ${progress > 0 ? progress + '%' : ''}` : t.status_idle}
                     </span>
                 </div>
                 <button 
                    onClick={handleProcess}
                    disabled={files.length === 0 || isProcessing || (activeTool === 'split' && splitMode === 'column' && !splitColumn)}
                    className={`h-9 lg:h-10 px-6 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 rounded-md text-xs lg:text-sm hover:bg-black dark:hover:bg-white hover:scale-105 active:scale-95 disabled:opacity-30 disabled:scale-100 disabled:cursor-not-allowed transition-all flex items-center gap-2 shadow-lg shadow-black/5 dark:shadow-white/5 ${txtClass('font-bold')}`}
                 >
                    {isProcessing ? <div className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin"></div> : <DownloadIcon />}
                    {t.btn_run}
                 </button>
             </div>
        </div>
    </div>
  );
};