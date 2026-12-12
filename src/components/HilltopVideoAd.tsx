import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';

type FluidPlayerFactory = typeof import('fluid-player').default;
type FluidPlayerInstance = ReturnType<FluidPlayerFactory>;

const HILLTOPADS_VAST_TAG =
  'https://faithfuloccasion.com/dLmGFdz.d-GDN/vmZ/GpUx/seWmx9PuWZMUClakFPRTDcR3DMNjcIj1/MIDAkIt/NGzSc-yxMmjQU/xwMywD';
const PLACEHOLDER_VIDEO = '/hilltop-ad-placeholder.mp4';

export default function HilltopVideoAd() {
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const playerFactoryRef = useRef<FluidPlayerFactory | null>(null);
  const playerRef = useRef<FluidPlayerInstance | null>(null);
  const [isPlayerLoading, setIsPlayerLoading] = useState(true);
  const [isAdPlaying, setIsAdPlaying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const disposePlayer = () => {
    playerRef.current?.destroy();
    playerRef.current = null;
    playerContainerRef.current?.replaceChildren();
  };

  useEffect(() => {
    let isCancelled = false;
    const playerContainer = playerContainerRef.current;
    Promise.all([
      import('fluid-player'),
      import('fluid-player/src/css/fluidplayer.css'),
    ])
      .then(([playerModule]) => {
        if (isCancelled) return;
        playerFactoryRef.current = playerModule.default;
        setIsPlayerLoading(false);
      })
      .catch((error: unknown) => {
        if (isCancelled) return;
        console.error('Failed to load the VAST video player.', error);
        setErrorMessage('The video ad player could not be loaded. Please try again later.');
        setIsPlayerLoading(false);
      });

    return () => {
      isCancelled = true;
      playerRef.current?.destroy();
      playerRef.current = null;
      playerContainer?.replaceChildren();
    };
  }, []);

  const handlePlayAd = () => {
    const container = playerContainerRef.current;
    const createPlayer = playerFactoryRef.current;
    if (!container || !createPlayer) {
      setErrorMessage('The video ad player is not available. Please try again later.');
      return;
    }

    disposePlayer();
    setErrorMessage(null);

    const video = document.createElement('video');
    video.src = PLACEHOLDER_VIDEO;
    video.preload = 'none';
    video.playsInline = true;
    container.appendChild(video);

    const finishAd = () => {
      playerRef.current?.pause();
      setIsAdPlaying(false);
    };

    const noAdAvailable = () => {
      playerRef.current?.pause();
      setIsAdPlaying(false);
      setErrorMessage('No video ad is available right now.');
    };

    try {
      const player = createPlayer(video, {
        layoutControls: {
          autoPlay: false,
          fillToContainer: true,
          playButtonShowing: false,
          preload: 'none',
          title: '',
        },
        vastOptions: {
          adList: [{ roll: 'preRoll', vastTag: HILLTOPADS_VAST_TAG }],
          adText: '',
          adCTAText: false,
          showPlayButton: false,
          vastTimeout: 10000,
          vastAdvanced: {
            noVastVideoCallback: noAdAvailable,
            vastVideoSkippedCallback: finishAd,
            vastVideoEndedCallback: finishAd,
          },
        },
      });

      playerRef.current = player;
      setIsAdPlaying(true);
      player.play();
    } catch (error) {
      console.error('Failed to start the HilltopAds VAST ad.', error);
      disposePlayer();
      setIsAdPlaying(false);
      setErrorMessage('The ad could not be started. Please try again later.');
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-gray-100 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-700/50">
      <div
        ref={playerContainerRef}
        className="relative aspect-video w-full overflow-hidden rounded-lg bg-black"
      />
      <div className="mt-3 flex justify-center">
        <button
          type="button"
          onClick={handlePlayAd}
          disabled={isPlayerLoading || isAdPlaying || !playerFactoryRef.current}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-400 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:focus:ring-offset-gray-800"
        >
          <Play className="h-4 w-4 fill-current" aria-hidden="true" />
          {isPlayerLoading ? 'Loading player…' : isAdPlaying ? 'Ad playing…' : 'Play ad'}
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
