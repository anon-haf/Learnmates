import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAds } from '../context/AdsContext';

/**
 * Jubna native widget. Their script scans the page for `.JC-WIDGET-DMROOT`
 * elements and fills the one whose `data-widget-id` matches, so both values
 * below must match the widget issued in the Jubna dashboard.
 */
const JUBNA_WIDGET_SCRIPT_SRC = 'https://static.jubnaadserve.com/api/widget.js';
const JUBNA_WIDGET_ID = '5b35753254df8af4a23f57b71d3e778a';
const ADSENSE_SCRIPT_SRC =
  'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6654325891294799';

export function SupportAdSense() {
  const { adsEnabled, isAdsPreferenceLoading } = useAds();

  useEffect(() => {
    if (!adsEnabled || isAdsPreferenceLoading) return;

    const script = document.createElement('script');
    script.async = true;
    script.src = ADSENSE_SCRIPT_SRC;
    script.crossOrigin = 'anonymous';
    script.dataset.adsenseLoader = 'true';
    document.head.appendChild(script);

    return () => {
      script.remove();
    };
  }, [adsEnabled, isAdsPreferenceLoading]);

  return null;
}

/**
 * Renders the Jubna native widget in the normal document flow so it never covers
 * page content, and only for users who opted in to supporting the platform.
 */
export function SupportNativeBanner() {
  const { adsEnabled } = useAds();
  const location = useLocation();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!adsEnabled) return;
    const container = containerRef.current;
    if (!container) return;

    const loadWidget = () => {
      container.replaceChildren();
      document.querySelectorAll('script[data-jubna-widget-loader]').forEach((script) => script.remove());

      const script = document.createElement('script');
      script.type = 'text/javascript';
      script.async = true;
      script.src = JUBNA_WIDGET_SCRIPT_SRC;
      script.dataset.jubnaWidgetLoader = 'true';
      document.body.appendChild(script);
    };

    loadWidget();
    const retryTimeout = window.setTimeout(() => {
      if (container.isConnected && container.childElementCount === 0) {
        loadWidget();
      }
    }, 3000);

    return () => {
      window.clearTimeout(retryTimeout);
      document.querySelectorAll('script[data-jubna-widget-loader]').forEach((script) => script.remove());
    };
  }, [adsEnabled, location.key]);

  return (
    <div className={`w-full bg-blue-100 dark:bg-blue-950 ${adsEnabled ? '' : 'hidden'}`}>
      <div className="mx-auto w-full max-w-3xl px-4 py-4">
        <p className="mb-1 text-center text-[10px] font-semibold uppercase tracking-[0.2em] text-blue-700 dark:text-blue-200">
          Advertisement
        </p>
        <div
          ref={containerRef}
          className="JC-WIDGET-DMROOT min-h-[90px] w-full overflow-hidden"
          data-widget-id={JUBNA_WIDGET_ID}
        />
      </div>
    </div>
  );
}
