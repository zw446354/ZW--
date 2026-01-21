
import React, { useState, useEffect, useRef } from 'react';
import { ChartIcon } from './Icons';
import { TRANSLATIONS } from '../locales';
import { Language } from '../types';

interface DashboardViewerProps {
  lang: Language;
}

type DashboardId = 'sales' | 'repurchase';

interface DashboardDef {
  id: DashboardId;
  titleKey: string;
  descKey: string;
  embedUrl: string;
}

export const DashboardViewer: React.FC<DashboardViewerProps> = ({ lang }) => {
  const activeAnalysisId = useRef<number>(0);
  const [activeDashboard, setActiveDashboard] = useState<DashboardId>('sales');
  const [isLoading, setIsLoading] = useState(true);
  const [scale, setScale] = useState(1);
  const containerRef = useRef<HTMLDivElement>(null);

  const t = TRANSLATIONS[lang].dashboard;
  const isEn = lang === 'en';
  const txtClass = (base: string = '') => isEn ? `${base} font-bold font-mono uppercase tracking-wider` : `${base} font-normal`;

  // Original Dashboard Dimensions
  const DASHBOARD_WIDTH = 1600;
  const DASHBOARD_HEIGHT = 900;

  const dashboards: DashboardDef[] = [
    {
      id: 'sales',
      titleKey: 'sales_dashboard',
      descKey: 'sales_desc',
      // RESTORED: toolbar=top to show full screen button
      embedUrl: 'https://public.tableau.com/views/dashboard_17332310320340/sheet0?:showVizHome=no&:embed=true&:toolbar=top&:tabs=no'
    },
    {
      id: 'repurchase',
      titleKey: 'repurchase_dashboard',
      descKey: 'repurchase_desc',
      // RESTORED: toolbar=top to show full screen button
      embedUrl: 'https://public.tableau.com/views/_17575699034240/sheet1_1?:showVizHome=no&:embed=true&:toolbar=top&:tabs=no'
    }
  ];

  const currentDash = dashboards.find(d => d.id === activeDashboard);

  useEffect(() => {
    setIsLoading(true);
  }, [activeDashboard]);

  // Responsive Scaling Logic
  useEffect(() => {
    const handleResize = () => {
        if (!containerRef.current) return;
        const availableWidth = containerRef.current.offsetWidth;
        // Calculate scale needed to fit 1600px into available width
        // Limit max scale to 1 to prevent upscaling blurriness on huge screens (optional)
        const newScale = Math.min((availableWidth) / DASHBOARD_WIDTH, 1);
        setScale(newScale);
    };

    // Initial calculation
    handleResize();

    // Use ResizeObserver for more robust size tracking
    const observer = new ResizeObserver(handleResize);
    if (containerRef.current) {
        observer.observe(containerRef.current);
    }

    return () => {
        observer.disconnect();
    };
  }, []);

  return (
    // Changed outer container to "glass-panel" to match Batch/Studio tabs consistency
    <div className="flex flex-col lg:flex-row h-full w-full gap-0 glass-panel overflow-hidden animate-in fade-in rounded-lg border border-zinc-200 dark:border-white/5 transition-colors duration-300">
        
        {/* Left Column: Theme-Aware Dashboard Menu */}
        {/* Mobile: Top (auto height, max 40%), Desktop: Left (w-72) */}
        <div className="w-full lg:w-72 shrink-0 flex flex-col bg-zinc-50/50 dark:bg-zinc-900/50 border-b lg:border-b-0 lg:border-r border-zinc-200 dark:border-white/5 transition-colors duration-300 max-h-[40vh] lg:max-h-full">
           {/* Header */}
           <div className="h-12 lg:h-16 flex items-center px-4 lg:px-6 border-b border-zinc-200 dark:border-white/5 shrink-0">
              <div className="flex items-center gap-2 text-cyan-600 dark:text-cyan-500">
                  <div className="w-1.5 h-4 bg-cyan-600 dark:bg-cyan-500 rounded-sm"></div>
                  <h3 className={`text-xs lg:text-sm tracking-widest text-zinc-800 dark:text-white ${txtClass('font-bold')}`}>{t.menu_title}</h3>
              </div>
           </div>

           {/* Menu List */}
           <div className="flex-1 p-3 lg:p-4 overflow-y-auto custom-scrollbar flex flex-col gap-2">
              {dashboards.map(dash => {
                 const isActive = activeDashboard === dash.id;
                 return (
                   <button 
                     key={dash.id}
                     onClick={() => setActiveDashboard(dash.id)} 
                     className={`flex items-center gap-3 p-3 rounded-md text-left transition-all duration-300 group border ${
                        isActive 
                        ? 'bg-cyan-50 border-cyan-200 shadow-sm dark:bg-cyan-950/30 dark:border-cyan-500/30 dark:shadow-[0_0_15px_rgba(6,182,212,0.1)]' 
                        : 'bg-transparent border-transparent hover:bg-zinc-200/50 dark:hover:bg-white/5 dark:hover:border-white/5'
                     }`}
                   >
                        <div className={`p-2 rounded-md transition-colors ${
                            isActive 
                            ? 'bg-cyan-500 text-white dark:text-black' 
                            : 'bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-500 group-hover:text-zinc-700 dark:group-hover:text-zinc-300'
                        }`}>
                            <ChartIcon width="18" height="18" />
                        </div>
                        <div className="min-w-0">
                            <div className={`text-xs lg:text-sm truncate transition-colors ${txtClass('font-bold')} ${
                                isActive 
                                ? 'text-cyan-700 dark:text-cyan-400' 
                                : 'text-zinc-600 dark:text-zinc-400 group-hover:text-zinc-900 dark:group-hover:text-zinc-200'
                            }`}>
                                {(t as any)[dash.titleKey]}
                            </div>
                            <div className={`text-[10px] truncate ${txtClass()} ${
                                isActive 
                                ? 'text-cyan-600/70 dark:text-cyan-500/60' 
                                : 'text-zinc-400 dark:text-zinc-600'
                            }`}>
                                {(t as any)[dash.descKey]}
                            </div>
                        </div>
                        {isActive && <div className="ml-auto w-1.5 h-1.5 rounded-full bg-cyan-500 dark:bg-cyan-400 shadow-[0_0_8px_rgba(6,182,212,0.5)] dark:shadow-[0_0_8px_rgba(34,211,238,0.8)]"></div>}
                   </button>
                 );
              })}
           </div>

           {/* Footer Info */}
           <div className="p-3 lg:p-4 bg-zinc-100/30 dark:bg-[#0a0a0a]/30 border-t border-zinc-200 dark:border-white/5 transition-colors duration-300 shrink-0 hidden lg:block">
              <div className="flex items-center gap-2 mb-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  <span className="text-[10px] text-zinc-500 font-bold uppercase tracking-wider">{t.status_connected}</span>
              </div>
              <p className="text-[10px] text-zinc-400 dark:text-zinc-600">
                  {t.tableau_hint}
              </p>
           </div>
        </div>

        {/* Right Column: Scaled Viewer Area */}
        {/* Background adjusted to be subtle, letting the iframe dashboard (usually white/dark) take precedence */}
        <div className="flex-1 flex flex-col relative bg-white/50 dark:bg-zinc-950/50 overflow-hidden transition-colors duration-300 min-h-[300px]">
            {/* Toolbar / Header */}
            <div className="h-10 lg:h-12 border-b border-zinc-200 dark:border-white/5 flex items-center justify-between px-4 bg-white/50 dark:bg-zinc-900/50 transition-colors duration-300 backdrop-blur-sm shrink-0">
                <div className="flex items-center gap-2">
                    <span className="text-[10px] lg:text-xs text-zinc-400 dark:text-zinc-500 uppercase font-bold">{t.view_mode}:</span>
                    {/* Changed from text-xs/font-bold to text-sm/font-normal as requested */}
                    <span className="text-xs lg:text-sm text-zinc-700 dark:text-zinc-200 font-normal truncate max-w-[150px] lg:max-w-none">{(t as any)[currentDash?.titleKey || '']}</span>
                </div>
                <div className="flex items-center gap-4">
                    <div className="hidden lg:flex items-center gap-2 text-[10px] text-zinc-400 dark:text-zinc-600 font-mono">
                        <span>{t.original_size}: {DASHBOARD_WIDTH}x{DASHBOARD_HEIGHT}</span>
                        <span className="text-zinc-300 dark:text-zinc-800">|</span>
                        <span>{t.scale}: {(scale * 100).toFixed(0)}%</span>
                    </div>
                    <a 
                        href={currentDash?.embedUrl.replace('&:embed=true', '')} 
                        target="_blank" 
                        rel="noreferrer"
                        className="text-[10px] px-2 py-1 rounded border border-zinc-200 dark:border-white/10 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-300 hover:border-zinc-300 dark:hover:border-white/20 transition-colors uppercase font-bold"
                    >
                        {t.open_ext} ↗
                    </a>
                </div>
            </div>

            {/* Dashboard Container with Transforms */}
            <div 
                ref={containerRef}
                // FIXED: Changed bg-zinc-50 dark:bg-black -> bg-zinc-50/50 dark:bg-zinc-900/50 to match left sidebar
                className="flex-1 relative w-full h-full overflow-hidden bg-zinc-50/50 dark:bg-zinc-900/50 flex flex-col transition-colors duration-300"
            >
                {/* The loading animation you liked */}
                {isLoading && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center z-20 bg-white/90 dark:bg-black/90 backdrop-blur-sm transition-opacity duration-500">
                        <div className="relative w-12 h-12 lg:w-16 lg:h-16 mb-4">
                            <div className="absolute inset-0 border-t-2 border-cyan-500 rounded-full animate-spin"></div>
                            <div className="absolute inset-2 border-r-2 border-purple-500 rounded-full animate-spin reverse"></div>
                        </div>
                        <p className={`text-[10px] lg:text-xs text-zinc-500 dark:text-cyan-500/80 tracking-widest animate-pulse ${txtClass('font-bold')}`}>{t.loading}</p>
                    </div>
                )}
                
                {/* The scaling wrapper */}
                <div 
                    style={{
                        width: `${DASHBOARD_WIDTH}px`,
                        height: `${DASHBOARD_HEIGHT}px`,
                        transform: `scale(${scale})`,
                        transformOrigin: 'top left',
                    }}
                    className="origin-top-left transition-transform duration-300 ease-out"
                >
                    {currentDash && (
                        <iframe
                            key={currentDash.id}
                            src={currentDash.embedUrl}
                            className="w-full h-full border-none bg-transparent"
                            onLoad={() => setIsLoading(false)}
                            title="Tableau Dashboard"
                            allowFullScreen
                        />
                    )}
                </div>
            </div>
        </div>
    </div>
  );
};