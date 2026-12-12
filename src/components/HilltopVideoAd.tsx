import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { loadImaSdk } from '@alugha/ima';
import type { google } from '@alugha/ima';

const HILLTOPADS_VAST_TAG =
  'https://faithfuloccasion.com/dLmGFdz.d-GDN/vmZ/GpUx/seWmx9PuWZMUClakFPRTDcR3DMNjcIj1/MIDAkIt/NGzSc-yxMmjQU/xwMywD';

let imaSdkPromise: Promise<typeof google.ima> | null = null;

function getImaSdk() {
  if (!imaSdkPromise) {
    imaSdkPromise = loadImaSdk().catch((error: unknown) => {
      imaSdkPromise = null;
      throw error;
    });
  }

  return imaSdkPromise;
}

export default function HilltopVideoAd() {
  const playerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const adContainerRef = useRef<HTMLDivElement>(null);
  const imaRef = useRef<typeof google.ima | null>(null);
  const adsLoaderRef = useRef<google.ima.AdsLoader | null>(null);
  const adsManagerRef = useRef<google.ima.AdsManager | null>(null);
  const displayContainerRef = useRef<google.ima.AdDisplayContainer | null>(null);
  const isMountedRef = useRef(true);
  const [isSdkLoading, setIsSdkLoading] = useState(true);
  const [isAdPlaying, setIsAdPlaying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const clearAdSession = () => {
    const adsManager = adsManagerRef.current;
    adsManagerRef.current = null;
    const adsLoader = adsLoaderRef.current;
    adsLoaderRef.current = null;
    const displayContainer = displayContainerRef.current;
    displayContainerRef.current = null;

    adsManager?.destroy();
    adsLoader?.destroy();
    displayContainer?.destroy();

    if (isMountedRef.current) {
      setIsAdPlaying(false);
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    getImaSdk()
      .then((ima) => {
        if (!isMountedRef.current) return;
        imaRef.current = ima;
        setIsSdkLoading(false);
      })
      .catch((error: unknown) => {
        if (!isMountedRef.current) return;
        console.error('Failed to load the video ad player.', error);
        setErrorMessage('The video ad player could not be loaded. Please try again later.');
        setIsSdkLoading(false);
      });

    return () => {
      isMountedRef.current = false;
      adsManagerRef.current?.destroy();
      adsLoaderRef.current?.destroy();
      displayContainerRef.current?.destroy();
      adsManagerRef.current = null;
      adsLoaderRef.current = null;
      displayContainerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isAdPlaying) return;

    const resizeAd = () => {
      const bounds = playerRef.current?.getBoundingClientRect();
      const ima = imaRef.current;
      if (!bounds || !ima || !adsManagerRef.current) return;

      adsManagerRef.current.resize(
        Math.max(1, Math.round(bounds.width)),
        Math.max(1, Math.round(bounds.height)),
        ima.ViewMode.NORMAL,
      );
    };

    window.addEventListener('resize', resizeAd);
    return () => window.removeEventListener('resize', resizeAd);
  }, [isAdPlaying]);

  const handleAdError = (event: google.ima.AdErrorEvent) => {
    if (!isMountedRef.current) return;
    console.error('HilltopAds VAST playback failed.', event.getError());
    clearAdSession();
    setErrorMessage('The ad could not be played. Please try again later.');
  };

  const handleAdsManagerLoaded = (event: google.ima.AdsManagerLoadedEvent) => {
    if (!isMountedRef.current) return;
    const ima = imaRef.current;
    const video = videoRef.current;
    const player = playerRef.current;
    if (!ima || !video || !player) {
      console.error('The video ad player is no longer available.');
      clearAdSession();
      setErrorMessage('The ad could not be played. Please try again later.');
      return;
    }

    try {
      const adsManager = event.getAdsManager(video);
      adsManagerRef.current = adsManager;
      adsManager.addEventListener(ima.AdEvent.Type.ALL_ADS_COMPLETED, clearAdSession);
      adsManager.addEventListener(ima.AdErrorEvent.Type.AD_ERROR, handleAdError);

      const bounds = player.getBoundingClientRect();
      adsManager.init(
        Math.max(1, Math.round(bounds.width)),
        Math.max(1, Math.round(bounds.height)),
        ima.ViewMode.NORMAL,
      );
      adsManager.start();
    } catch (error) {
      console.error('Failed to start the HilltopAds VAST ad.', error);
      clearAdSession();
      setErrorMessage('The ad could not be started. Please try again later.');
    }
  };

  const handlePlayAd = () => {
    const ima = imaRef.current;
    const adContainer = adContainerRef.current;
    const video = videoRef.current;
    const player = playerRef.current;
    if (!ima || !adContainer || !video || !player) {
      setErrorMessage('The video ad player is not ready. Please try again later.');
      return;
    }

    setErrorMessage(null);

    try {
      const displayContainer = new ima.AdDisplayContainer(adContainer, video);
      displayContainerRef.current = displayContainer;
      displayContainer.initialize();

      const adsLoader = new ima.AdsLoader(displayContainer);
      adsLoaderRef.current = adsLoader;
      adsLoader.addEventListener(
        ima.AdsManagerLoadedEvent.Type.ADS_MANAGER_LOADED,
        handleAdsManagerLoaded,
      );
      adsLoader.addEventListener(ima.AdErrorEvent.Type.AD_ERROR, handleAdError);

      const bounds = player.getBoundingClientRect();
      const slotWidth = Math.max(1, Math.round(bounds.width));
      const slotHeight = Math.max(1, Math.round(bounds.height));
      const adsRequest = new ima.AdsRequest();
      adsRequest.adTagUrl = HILLTOPADS_VAST_TAG;
      adsRequest.linearAdSlotWidth = slotWidth;
      adsRequest.linearAdSlotHeight = slotHeight;
      adsRequest.nonLinearAdSlotWidth = slotWidth;
      adsRequest.nonLinearAdSlotHeight = slotHeight;

      setIsAdPlaying(true);
      adsLoader.requestAds(adsRequest);
    } catch (error) {
      console.error('Failed to request the HilltopAds VAST ad.', error);
      clearAdSession();
      setErrorMessage('The ad could not be started. Please try again later.');
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-gray-100 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-700/50">
      <div
        ref={playerRef}
        className="relative aspect-video w-full overflow-hidden rounded-lg bg-black"
      >
        <video
          ref={videoRef}
          className="h-full w-full object-contain"
          playsInline
          aria-label="Video advertisement"
        />
        <div ref={adContainerRef} className="absolute inset-0" />
      </div>
      <div className="mt-3 flex justify-center">
        <button
          type="button"
          onClick={handlePlayAd}
          disabled={isSdkLoading || isAdPlaying || !imaRef.current}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:focus:ring-offset-gray-800"
        >
          <Play className="h-4 w-4 fill-current" aria-hidden="true" />
          {isSdkLoading ? 'Loading player…' : isAdPlaying ? 'Ad playing…' : 'Play ad'}
        </button>
      </div>
      {errorMessage && (
        <p role="alert" className="mt-2 text-center text-sm text-red-600 dark:text-red-400">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
