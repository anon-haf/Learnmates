import { useEffect, useRef } from 'react';
import { useAds } from '../context/AdsContext';

/**
 * Jubna native widget. Their script scans the page for `.JC-WIDGET-DMROOT`
 * elements and fills the one whose `data-widget-id` matches, so both values
 * below must match the widget issued in the Jubna dashboard.
 */
const JUBNA_WIDGET_SCRIPT_SRC = 'https://static.jubnaadserve.com/api/widget.js';
const JUBNA_WIDGET_ID = '5b35753254df8af4a23f57b71d3e778a';

let jubnaWidgetInjected = false;

/**
 * Renders the Jubna native widget in the normal document flow so it never covers
 * page content, and only for users who opted in to supporting the platform.
 */
export function SupportNativeBanner() {
  const { adsEnabled } = useAds();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!adsEnabled || jubnaWidgetInjected) return;
    if (!containerRef.current) return;

    jubnaWidgetInjected = true;
    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.async = true;
    script.src = JUBNA_WIDGET_SCRIPT_SRC;
    document.body.appendChild(script);
  }, [adsEnabled]);

  return (
    <div className={`mx-auto w-full max-w-3xl px-4 py-4 ${adsEnabled ? '' : 'hidden'}`}>
      <p className="mb-1 text-center text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400 dark:text-slate-500">
        Advertisement
      </p>
      <div
        ref={containerRef}
        className="JC-WIDGET-DMROOT min-h-[90px] w-full overflow-hidden"
        data-widget-id={JUBNA_WIDGET_ID}
      />
    </div>
  );
}
