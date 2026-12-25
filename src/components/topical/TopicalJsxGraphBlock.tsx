import React, { useMemo, useState } from 'react';
import { Code2, RotateCcw } from 'lucide-react';

interface TopicalJsxGraphBlockProps {
  code: string;
  title?: string;
}

const JSXGRAPH_VERSION = '1.11.1';
const JSXGRAPH_CSS_URL = `https://cdn.jsdelivr.net/npm/jsxgraph@${JSXGRAPH_VERSION}/distrib/jsxgraph.css`;
const JSXGRAPH_JS_URL = `https://cdn.jsdelivr.net/npm/jsxgraph@${JSXGRAPH_VERSION}/distrib/jsxgraphcore.js`;

function escapeClosingScriptTag(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}

function buildJsxGraphSrcDoc(code: string): string {
  const safeCode = escapeClosingScriptTag(code);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${JSXGRAPH_CSS_URL}" />
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #ffffff;
      font-family: Inter, system-ui, -apple-system, sans-serif;
    }
    #jxgbox {
      width: 100%;
      height: 100%;
      border: 0;
    }
    #jxg-error {
      display: none;
      margin: 12px;
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid #fecaca;
      background: #fef2f2;
      color: #991b1b;
      font-size: 13px;
      line-height: 1.45;
      white-space: pre-wrap;
    }
    #jxg-anim-controls {
      position: fixed;
      right: 10px;
      bottom: 10px;
      display: none;
      align-items: center;
      gap: 6px;
      padding: 4px;
      border-radius: 9999px;
      background: rgba(255, 255, 255, 0.92);
      border: 1px solid #e5e7eb;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
      backdrop-filter: blur(4px);
      z-index: 20;
    }
    #jxg-anim-controls button {
      appearance: none;
      border: 0;
      background: transparent;
      color: #1f2937;
      font-family: inherit;
      font-size: 11px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 9999px;
      cursor: pointer;
    }
    #jxg-anim-controls button:hover {
      background: #f3f4f6;
    }
    #jxg-anim-toggle {
      background: #4f46e5 !important;
      color: #ffffff !important;
    }
    #jxg-anim-toggle:hover {
      background: #4338ca !important;
    }
  </style>
</head>
<body>
  <div id="jxgbox" class="jxgbox"></div>
  <div id="jxg-anim-controls" aria-label="Animation controls">
    <button id="jxg-anim-toggle" type="button">Pause</button>
    <button id="jxg-anim-restart" type="button">Replay</button>
  </div>
  <div id="jxg-error" role="alert"></div>
  <script src="${JSXGRAPH_JS_URL}"></script>
  <script>
    (function () {
      var box = document.getElementById('jxgbox');
      var errorEl = document.getElementById('jxg-error');
      var animControls = document.getElementById('jxg-anim-controls');
      var animToggle = document.getElementById('jxg-anim-toggle');
      var animRestart = document.getElementById('jxg-anim-restart');
      var activeRaf = null;
      function showError(message) {
        if (activeRaf !== null) {
          cancelAnimationFrame(activeRaf);
          activeRaf = null;
        }
        if (animControls) animControls.style.display = 'none';
        if (box) box.style.display = 'none';
        if (errorEl) {
          errorEl.style.display = 'block';
          errorEl.textContent = message;
        }
      }
      function animate(stepFn, options) {
        if (typeof stepFn !== 'function') return null;
        if (activeRaf !== null) {
          cancelAnimationFrame(activeRaf);
          activeRaf = null;
        }
        var opts = options || {};
        var duration = Math.max(200, Number(opts.duration) || 4000);
        var loop = opts.loop !== false;
        var pingPong = Boolean(opts.pingPong);
        var autoplay = opts.autoplay !== false;
        var elapsed = 0;
        var lastTime = null;
        var playing = autoplay;

        function computeT(ms) {
          var cycle = pingPong ? duration * 2 : duration;
          var pos = loop ? (ms % cycle) : Math.min(ms, cycle);
          if (pingPong && pos > duration) {
            return Math.max(0, 1 - (pos - duration) / duration);
          }
          return Math.min(1, Math.max(0, pos / duration));
        }

        function updateLabel() {
          if (animToggle) animToggle.textContent = playing ? 'Pause' : 'Play';
        }

        function renderAt(ms) {
          try {
            stepFn(computeT(ms));
            return true;
          } catch (err) {
            showError('Animation error: ' + (err && err.message ? err.message : String(err)));
            return false;
          }
        }

        function tick(now) {
          if (!playing) {
            activeRaf = null;
            return;
          }
          if (lastTime === null) lastTime = now;
          elapsed += Math.max(0, now - lastTime);
          lastTime = now;
          if (!renderAt(elapsed)) return;
          var endMs = pingPong ? duration * 2 : duration;
          if (!loop && elapsed >= endMs) {
            playing = false;
            activeRaf = null;
            updateLabel();
            return;
          }
          activeRaf = requestAnimationFrame(tick);
        }

        function play() {
          var endMs = pingPong ? duration * 2 : duration;
          if (!loop && elapsed >= endMs) elapsed = 0;
          if (playing) return;
          playing = true;
          lastTime = null;
          updateLabel();
          activeRaf = requestAnimationFrame(tick);
        }

        function pause() {
          playing = false;
          lastTime = null;
          if (activeRaf !== null) {
            cancelAnimationFrame(activeRaf);
            activeRaf = null;
          }
          updateLabel();
        }

        function restart() {
          elapsed = 0;
          lastTime = null;
          if (!renderAt(0)) return;
          playing = true;
          updateLabel();
          if (activeRaf === null) activeRaf = requestAnimationFrame(tick);
        }

        if (animControls) animControls.style.display = 'flex';
        if (animToggle) {
          animToggle.onclick = function () {
            if (playing) pause();
            else play();
          };
        }
        if (animRestart) {
          animRestart.onclick = function () {
            restart();
          };
        }

        updateLabel();
        if (!renderAt(0)) return null;
        if (playing) activeRaf = requestAnimationFrame(tick);
        return {
          play: play,
          pause: pause,
          restart: restart,
          setProgress: function (t) {
            var clamped = Math.min(1, Math.max(0, Number(t) || 0));
            elapsed = clamped * duration;
            renderAt(elapsed);
          }
        };
      }
      if (typeof window.JXG === 'undefined') {
        showError('Could not load JSXGraph. Check your network connection and try resetting the diagram.');
        return;
      }
      try {
${safeCode}
      } catch (err) {
        showError('Could not render diagram: ' + (err && err.message ? err.message : String(err)));
      }
    })();
  </script>
</body>
</html>`;
}

const TopicalJsxGraphBlock: React.FC<TopicalJsxGraphBlockProps> = ({ code, title }) => {
  const [reloadCount, setReloadCount] = useState(0);
  const [showCode, setShowCode] = useState(false);
  const srcDoc = useMemo(() => buildJsxGraphSrcDoc(code), [code]);
  const label = title || 'Interactive diagram';

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800/70">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200">
            JSXGraph
          </span>
          <span className="truncate text-xs font-medium text-gray-700 dark:text-gray-200">
            {label}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setReloadCount(count => count + 1)}
            title="Reset diagram"
            className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Reset</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCode(previous => !previous)}
            title={showCode ? 'Hide JSXGraph code' : 'View JSXGraph code'}
            className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            <Code2 className="h-3 w-3" aria-hidden="true" />
            <span>{showCode ? 'Hide code' : 'Code'}</span>
          </button>
        </div>
      </div>
      <iframe
        key={reloadCount}
        title={label}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        className="block h-[340px] w-full border-0 bg-white"
      />
      {showCode && (
        <pre className="max-h-56 overflow-auto border-t border-gray-200 bg-gray-50 p-3 text-xs leading-relaxed text-gray-800 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-200">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
};

export default TopicalJsxGraphBlock;
