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
      cursor: grab;
    }
    #jxgbox.is-panning {
      cursor: grabbing !important;
    }
    #jxgbox.is-stretch-x {
      cursor: ew-resize !important;
    }
    #jxgbox.is-stretch-y {
      cursor: ns-resize !important;
    }
    .JXG_navigation,
    [id$="_navigationbar"] {
      display: none !important;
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
      var createdBoards = [];
      if (window.JXG && window.JXG.JSXGraph && typeof window.JXG.JSXGraph.initBoard === 'function') {
        var origInitBoard = window.JXG.JSXGraph.initBoard;
        window.JXG.JSXGraph.initBoard = function (container, attributes) {
          var attrs = Object.assign({}, attributes || {});
          attrs.showNavigation = false;
          attrs.showCopyright = false;
          attrs.pan = Object.assign({}, attrs.pan || {}, { enabled: false });
          attrs.zoom = Object.assign({}, attrs.zoom || {}, {
            enabled: true,
            wheel: false,
            needShift: false,
            pinchHorizontal: true,
            pinchVertical: true,
            pinchSensitivity: 10
          });
          var board = origInitBoard.call(window.JXG.JSXGraph, container, attrs);
          if (board) createdBoards.push(board);
          return board;
        };
      }
      function getStretchAxis(board, e) {
        var rect = box.getBoundingClientRect();
        var px = e.clientX - rect.left;
        var py = e.clientY - rect.top;
        // Prefer proximity to the board's x/y axes when visible
        try {
          if (window.JXG && window.JXG.Coords && window.JXG.COORDS_BY_USER) {
            var origin = new window.JXG.Coords(window.JXG.COORDS_BY_USER, [0, 0], board).scrCoords;
            var ox = origin[1];
            var oy = origin[2];
            if (isFinite(ox) && isFinite(oy) && ox >= 0 && ox <= rect.width && oy >= 0 && oy <= rect.height) {
              return Math.abs(px - ox) <= Math.abs(py - oy) ? 'y' : 'x';
            }
          }
        } catch (_err) {}
        // Fallback: position relative to center of container
        var dx = Math.abs(px - rect.width / 2) / (rect.width / 2);
        var dy = Math.abs(py - rect.height / 2) / (rect.height / 2);
        return dx >= dy ? 'x' : 'y';
      }
      var lastPointerEvent = null;
      function updateStretchCursor(e) {
        if (!e || !e.shiftKey || !createdBoards.length) {
          box.classList.remove('is-stretch-x', 'is-stretch-y');
          return;
        }
        var axis = getStretchAxis(createdBoards[0], e);
        box.classList.toggle('is-stretch-x', axis === 'x');
        box.classList.toggle('is-stretch-y', axis === 'y');
      }
      window.addEventListener('keyup', function (e) {
        if (e.key === 'Shift') box.classList.remove('is-stretch-x', 'is-stretch-y');
      });
      window.addEventListener('keydown', function (e) {
        if (e.key === 'Shift' && lastPointerEvent) updateStretchCursor(Object.assign({}, lastPointerEvent, { shiftKey: true, clientX: lastPointerEvent.clientX, clientY: lastPointerEvent.clientY }));
      });
      // Left-click drag panning (only when not dragging a movable JSXGraph object)
      var panState = null;
      box.addEventListener('mousedown', function (e) {
        if (e.button !== 0 || !createdBoards.length) return;
        for (var i = 0; i < createdBoards.length; i++) {
          var b = createdBoards[i];
          if (typeof b.getAllObjectsUnderMouse === 'function') {
            var hits = b.getAllObjectsUnderMouse(e) || [];
            var hasDraggable = hits.some(function (el) {
              return el && el.visProp && el.isDraggable && el.visProp.fixed !== true && el.elType !== 'axes' && el.elType !== 'axis' && el.elType !== 'grid';
            });
            if (hasDraggable) return;
          }
        }
        panState = {
          startX: e.clientX,
          startY: e.clientY,
          boards: createdBoards.map(function (b) {
            return { board: b, bbox: b.getBoundingBox().slice() };
          })
        };
        box.classList.add('is-panning');
        e.preventDefault();
      });
      window.addEventListener('mousemove', function (e) {
        lastPointerEvent = { clientX: e.clientX, clientY: e.clientY };
        if (!panState) {
          updateStretchCursor(e);
          return;
        }
        var dxPx = e.clientX - panState.startX;
        var dyPx = e.clientY - panState.startY;
        var rect = box.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        for (var i = 0; i < panState.boards.length; i++) {
          var entry = panState.boards[i];
          var b = entry.board;
          var startBbox = entry.bbox;
          try {
            var usrWidth = startBbox[2] - startBbox[0];
            var usrHeight = startBbox[1] - startBbox[3];
            var dxUsr = (dxPx / rect.width) * usrWidth;
            var dyUsr = (dyPx / rect.height) * usrHeight;
            b.setBoundingBox([
              startBbox[0] - dxUsr,
              startBbox[1] + dyUsr,
              startBbox[2] - dxUsr,
              startBbox[3] + dyUsr
            ], false);
            b.update();
          } catch (_err) {}
        }
      });
      window.addEventListener('mouseup', function () {
        if (!panState) return;
        panState = null;
        box.classList.remove('is-panning');
      });
      document.addEventListener('wheel', function (e) {
        if (!e.ctrlKey && !e.shiftKey) return;
        if (!createdBoards.length) return;
        e.preventDefault();
        e.stopPropagation();
        var delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        var zoomFactor = delta < 0 ? 1.12 : 1 / 1.12;
        for (var i = 0; i < createdBoards.length; i++) {
          var b = createdBoards[i];
          try {
            var bbox = b.getBoundingBox();
            if (!bbox || bbox.length !== 4) continue;
            var cx = (bbox[0] + bbox[2]) / 2;
            var cy = (bbox[1] + bbox[3]) / 2;
            if (typeof b.getUsrCoordsOfMouse === 'function') {
              var coords = b.getUsrCoordsOfMouse(e);
              if (coords && isFinite(coords[0]) && isFinite(coords[1])) {
                cx = coords[0];
                cy = coords[1];
              }
            }
            if (e.shiftKey && !e.ctrlKey) {
              var axis = getStretchAxis(b, e);
              updateStretchCursor(e);
              if (axis === 'x') {
                var newLeftX = cx - (cx - bbox[0]) / zoomFactor;
                var newRightX = cx + (bbox[2] - cx) / zoomFactor;
                b.setBoundingBox([newLeftX, bbox[1], newRightX, bbox[3]], false);
              } else {
                var newTopY = cy + (bbox[1] - cy) / zoomFactor;
                var newBottomY = cy - (cy - bbox[3]) / zoomFactor;
                b.setBoundingBox([bbox[0], newTopY, bbox[2], newBottomY], false);
              }
            } else {
              var newLeft = cx - (cx - bbox[0]) / zoomFactor;
              var newRight = cx + (bbox[2] - cx) / zoomFactor;
              var newTop = cy + (bbox[1] - cy) / zoomFactor;
              var newBottom = cy - (cy - bbox[3]) / zoomFactor;
              b.setBoundingBox([newLeft, newTop, newRight, newBottom], false);
            }
            b.update();
          } catch (_err) {
            // Ignore zoom errors for non-standard boards
          }
        }
      }, { passive: false });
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
    <div className="my-3 w-full max-w-[680px] overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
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
          <span className="hidden sm:inline text-[10px] text-gray-400 dark:text-gray-500 mr-1">
            Drag to pan · Ctrl zoom · Shift stretch
          </span>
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
        className="block w-full aspect-[16/10] border-0 bg-white"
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
