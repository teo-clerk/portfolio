import React, { useEffect, useImperativeHandle, useRef, useCallback, useState } from 'react';
import { useTerminal } from '../hooks/useTerminal';
import { useTypewriter } from '../hooks/useTypewriter';
import { useTiltEffect } from '../hooks/useTiltEffect';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useLatestRef } from '../hooks/useLatestRef';
import { isTouchLike } from '../utils/deviceTier';
import { PROMPT, SHELL_USER } from '../utils/prompt';
import { readStorage, writeStorage } from '../utils/storage';
import { PongGame } from './PongGame';
import SnakeGame from './SnakeGame';
import MatrixRain from './MatrixRain';
import CommandPalette from './CommandPalette';
import CommandChips from './CommandChips';

// Component to render a single line of output
// `isStreaming` is consumed only by the comparator below, which receives the
// whole props object, so it is intentionally not destructured here.
const OutputLine = React.memo(({ id, content, isAnimated, onAnimationComplete }) => {
  const { containerRef, skip } = useTypewriter(content, () => onAnimationComplete(id));

  if (!isAnimated) {
    return <div className="output-line" data-line={id} dangerouslySetInnerHTML={{ __html: content }} />;
  }

  return (
    <div
      ref={containerRef}
      className="output-line"
      data-line={id}
      onClick={skip}
    />
  );
}, (prevProps, nextProps) => {
  // A streaming line is rewritten in place on every token, and is deliberately
  // NOT animated (the arriving tokens are the animation). Without this check it
  // would hit the freeze below on its very first patch and never update again.
  if (prevProps.isStreaming || nextProps.isStreaming) {
    return prevProps.content === nextProps.content
      && prevProps.isStreaming === nextProps.isStreaming;
  }
  // If the line is static (not animated anymore), never re-render it.
  // This saves massive CPU overhead when typing new commands.
  if (!prevProps.isAnimated && !nextProps.isAnimated) return true;
  return prevProps.content === nextProps.content && prevProps.isAnimated === nextProps.isAnimated;
});
OutputLine.displayName = 'OutputLine';

/** Idle time before the first-visit hint appears, and the key that retires it. */
const IDLE_HINT_MS = 8000;
const HINT_SEEN_KEY = 'hintSeen';

/** Short enough for the prompt line of a phone, which has no ⌘ key either. */
const HINT_IDLE = 'try recruiter';
const HINT_TOUCH = "type 'help'";
const HINT_KEYBOARD = "type 'help' or ⌘K";

/** Width of a monospace character in font sizes, rounded up so a fallback font fits as well. */
const ART_CHAR_EM = 0.61;
/** Padding and border of a .whoami-card, left and right together. */
const CARD_INSET_PX = 38;

/** Shrink ASCII art that is wider than its line, however narrow the terminal gets. */
const fitArt = (art) => {
  const columns = Math.max(1, ...art.textContent.split('\n').map((line) => [...line].length));
  const inset = art.closest('.whoami-card') ? CARD_INSET_PX : 0;
  art.style.fontSize = `min(${art.style.fontSize || '0.75rem'}, (100cqi - ${inset}px) / ${(columns * ART_CHAR_EM).toFixed(2)})`;
};

/** The first line in the history (see useTerminal). */
const WELCOME_ID = 'init';

/** Tilt of the panel while it shares the screen. */
const DOCKED_TILT_DEG = 1.5;

const doomStyles = {
  wrapper: {
    position: 'absolute',
    inset: 0,
    zIndex: 9999,
    backgroundColor: '#000',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    borderRadius: '12px',
  },
  bar: {
    display: 'flex',
    justifyContent: 'space-between',
    padding: '15px 25px',
    backgroundColor: '#B22222',
    borderBottom: '2px solid #fff',
    border: 'none',
    width: '100%',
    cursor: 'pointer',
    alignItems: 'center',
    font: 'inherit',
  },
  barLabel: { color: '#fff', fontWeight: 'bold', fontSize: '1.1rem' },
  barClose: {
    background: '#fff', color: '#B22222', fontFamily: 'var(--font-mono)',
    fontSize: '1.2rem', fontWeight: 'bold', padding: '8px 16px', borderRadius: '6px',
  },
  frame: { width: '100%', height: '100%', border: 'none' },
};

/**
 * Extracted from the Terminal body so it can own a ref for the focus trap.
 *
 * Unlike Pong and Snake this overlay has no keyboard controls of its own, so it
 * had no way to close from the keyboard at all — the trap supplies Escape.
 */
const DoomOverlay = ({ onExit }) => {
  const containerRef = useRef(null);
  useFocusTrap(containerRef, { onEscape: onExit });

  return (
    <div
      ref={containerRef}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="DOOM"
      tabIndex={-1}
      style={doomStyles.wrapper}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onExit();
        }}
        style={doomStyles.bar}
      >
        <span style={doomStyles.barLabel}>
          DOOM.EXE (Click this bar, or press Esc, to close)
        </span>
        <span style={doomStyles.barClose}>X CLOSE</span>
      </button>
      {/* Third-party page: sandboxed so it can run its own scripts but cannot
          navigate this tab, open popups or submit forms; no referrer sent. */}
      <iframe
        src="https://silentspacemarine.com/"
        style={doomStyles.frame}
        title="DOOM"
        sandbox="allow-scripts allow-same-origin allow-pointer-lock"
        referrerPolicy="no-referrer"
        allow="fullscreen"
      />
    </div>
  );
};

/** The palette or a game is open. A focus call that was delayed must not reach behind it. */
const isDialogOpen = () => Boolean(document.querySelector('[role="dialog"]'));

const isEditable = (element) => Boolean(element?.closest?.('input, textarea, select, iframe, [contenteditable="true"]'));

/**
 * @param {{
 *   ref?: import('react').Ref<{ run: (command: string) => void }>,
 *   isExpanded?: boolean,
 *   onToggleExpand?: () => void,
 *   onOverlayChange?: (isActive: boolean) => void,
 *   onCommand?: (name: string) => void,
 *   initialCommand?: string | null,
 *   isInitialShortcut?: boolean,
 *   shouldFocus?: boolean,
 *   onUndock?: () => void,
 * }} props `ref.run` runs a command chosen outside the terminal (a planet, a button).
 *   `isInitialShortcut`: `initialCommand` came from a button, not from a link.
 *   `shouldFocus`: take the focus on mount. Not on the first screen: Tab starts at the top there, and typing reaches the prompt anyway.
 */
const Terminal = ({ ref, isExpanded = false, onToggleExpand, onOverlayChange, onCommand, initialCommand = null, isInitialShortcut = false, shouldFocus = false, onUndock }) => {
  const {
    history,
    inputVal,
    isTyping,
    setIsTyping,
    inputRef,
    terminalBodyRef,
    handleKeyDown,
    handleInputChange,
    runCommand,
    requestCommand,
    showGame,
    setShowGame,
    showMatrix,
    setShowMatrix,
    showDoom,
    setShowDoom,
    showSnake,
    setShowSnake,
  } = useTerminal({ initialCommand, isInitialShortcut, onUndock, onCommand });

  useImperativeHandle(ref, () => ({ run: requestCommand }));

  const wrapperRef = useRef(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [idleHint, setIdleHint] = useState(false);
  const [isTouch] = useState(isTouchLike);

  const overlayActive = showGame || showMatrix || showDoom || showSnake;

  // Called by a line when its typewriter finishes. Only the newest line may
  // end the "typing" state.
  //
  // It reads history through a ref and has a stable identity on purpose.
  // OutputLine's memo comparator freezes finished lines, so a line keeps the
  // callback from the render that created it. The previous inline closure
  // compared against `history.length` captured at that moment, so the welcome
  // line (created when it was the only line) always believed it was the newest:
  // a command run before the welcome text finished had its typing state cleared
  // from under it, which also let the tour and deep links start their next
  // command early.
  const historyRef = useLatestRef(history);
  const handleLineComplete = useCallback((id) => {
    const lines = historyRef.current;
    if (lines[lines.length - 1]?.id !== id) return;
    setIsTyping(false);
    // The welcome text arrives by itself, so it must not take the focus: Tab starts at the top of the page.
    if (id === WELCOME_ID) return;
    setTimeout(() => {
      const active = document.activeElement;
      // Never take the focus from a control outside the terminal, and on a
      // phone never open the keyboard over the answer someone tapped for.
      const isElsewhere = active && active !== document.body && !wrapperRef.current?.contains(active);
      if (isDialogOpen() || isElsewhere || (isTouchLike() && active !== inputRef.current)) return;
      inputRef.current?.focus();
    }, 10);
  }, [historyRef, setIsTyping, inputRef]);

  // Report overlay state upward so the WebGL background can stop rendering
  // while it is fully occluded.
  useEffect(() => {
    onOverlayChange?.(overlayActive);
  }, [overlayActive, onOverlayChange]);

  // Beside the solar system the pointer is mostly elsewhere, so the panel would
  // always be tilted while someone reads it: keep it slight.
  useTiltEffect(wrapperRef, { maxRotation: isExpanded ? 5 : DOCKED_TILT_DEG });

  // Cmd/Ctrl+K opens the palette from anywhere, including while output is
  // still being typed.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Typing always reaches the prompt, also right after a click on a planet or a
  // button. Focusing during keydown lets the same key land in the input.
  useEffect(() => {
    if (overlayActive || paletteOpen) return undefined;
    const onKey = (e) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length !== 1 || e.key === ' ' || isEditable(e.target)) return;
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlayActive, paletteOpen, inputRef]);

  // A blank CLI is the site's biggest bounce risk for non-technical visitors.
  // After a spell of no typing, nudge the placeholder toward the conversion
  // command. Fires once per browser: anyone who has typed here before already
  // knows how it works, and a returning visitor being nagged is worse than the
  // hint being missed.
  useEffect(() => {
    if (readStorage('localStorage', HINT_SEEN_KEY) === 'true') return;
    if (inputVal || isTyping || overlayActive) return;

    const timer = setTimeout(() => setIdleHint(true), IDLE_HINT_MS);
    return () => clearTimeout(timer);
  }, [inputVal, isTyping, overlayActive]);

  // Any keystroke means they found their way in — retire the hint for good.
  const handleTyped = (event) => {
    setIdleHint(false);
    writeStorage('localStorage', HINT_SEEN_KEY, 'true');
    handleInputChange(event);
  };

  const focusPrompt = useCallback(() => {
    if (!isDialogOpen()) inputRef.current?.focus();
  }, [inputRef]);

  const closePalette = useCallback(() => {
    setPaletteOpen(false);
    setTimeout(focusPrompt, 10);
  }, [focusPrompt]);

  // Upgrade generated `.command-highlight` spans into real keyboard-operable
  // controls. They are produced as raw HTML strings in dozens of places, so
  // this is done once here by observation rather than at every call site.
  useEffect(() => {
    const body = terminalBodyRef.current;
    if (!body) return;

    const markup = (el) => {
      if (!el.classList?.contains('command-highlight')) return;
      if (el.hasAttribute('data-a11y')) return;
      el.setAttribute('data-a11y', '1');
      el.setAttribute('role', 'button');
      el.setAttribute('tabindex', '0');
      const cmd = el.getAttribute('data-cmd');
      if (cmd) el.setAttribute('aria-label', `Run command: ${cmd}`);
    };

    // ASCII art is decorative: read character by character it is pure noise.
    // There are ~25 `.ascii-art` blocks emitted as raw HTML strings across
    // cvData and the command modules, so they are hidden here by observation
    // rather than by annotating every call site (same reasoning as the chips).
    const prepareArt = (el) => {
      if (!el.classList?.contains('ascii-art')) return;
      if (el.hasAttribute('aria-hidden')) return;
      el.setAttribute('aria-hidden', 'true');
      fitArt(el);
    };

    // The added node may itself be a chip (the typewriter appends each element
    // before filling it), so match the node as well as its descendants.
    const upgrade = (root) => {
      if (root.nodeType !== Node.ELEMENT_NODE) return;
      markup(root);
      prepareArt(root);
      root.querySelectorAll?.('.command-highlight:not([data-a11y])').forEach(markup);
      root.querySelectorAll?.('.ascii-art:not([aria-hidden])').forEach(prepareArt);
    };

    upgrade(body);
    const mo = new MutationObserver((records) => {
      records.forEach((r) => r.addedNodes.forEach(upgrade));
    });
    mo.observe(body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [terminalBodyRef]);

  const activateTarget = useCallback((target) => {
    if (!target?.classList?.contains('command-highlight')) return false;
    const cmd = target.getAttribute('data-cmd');
    if (cmd) runCommand(cmd);
    return true;
  }, [runCommand]);

  const handleWrapperClick = (e) => {
    if (activateTarget(e.target)) return;
    if (e.target.tagName === 'A') return;
    // Never steal focus when the user just dragged to select text.
    if (window.getSelection()?.toString()) return;
    if (inputRef.current && !isTyping) {
      inputRef.current.focus();
    }
  };

  const handleWrapperKeyDown = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target?.classList?.contains('command-highlight')) return;
    e.preventDefault();
    activateTarget(e.target);
  };

  // Stable identity: MatrixRain's effect depends on this, and an inline arrow
  // would tear down and restart the whole rain on every Terminal render.
  const handleMatrixExit = useCallback(() => {
    setShowMatrix(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [setShowMatrix, inputRef]);

  const handleGameExit = useCallback(() => {
    setShowGame(false);
    setTimeout(focusPrompt, 10);
  }, [setShowGame, focusPrompt]);

  const handleSnakeExit = useCallback(() => {
    setShowSnake(false);
    setTimeout(focusPrompt, 10);
  }, [setShowSnake, focusPrompt]);

  const handleDoomExit = useCallback(() => {
    setShowDoom(false);
    setTimeout(focusPrompt, 10);
  }, [setShowDoom, focusPrompt]);

  const firstHint = isTouch ? HINT_TOUCH : HINT_KEYBOARD;
  const hint = idleHint ? HINT_IDLE : firstHint;

  return (
    <>
      {/* Matrix rain overlay */}
      {showMatrix && <MatrixRain onExit={handleMatrixExit} />}

      {paletteOpen && <CommandPalette onClose={closePalette} onRun={runCommand} />}

      <div className="scanlines"></div>

      <div
        className="terminal-wrapper"
        id="terminal-wrapper"
        ref={wrapperRef}
        onClick={handleWrapperClick}
        onKeyDown={handleWrapperKeyDown}
      >
        <div className="terminal-glass"></div>

        <div className="terminal-content">
          <div className="terminal-header">
            <div className="traffic-lights">
              <div className="light red"></div>
              <div className="light yellow"></div>
              <div className="light green"></div>
            </div>
            <div className="terminal-title">{SHELL_USER}: ~</div>
            {onToggleExpand && (
              <button
                type="button"
                className="terminal-expand"
                aria-pressed={isExpanded}
                aria-label={isExpanded ? 'Shrink the terminal' : 'Expand the terminal'}
                title={isExpanded ? 'Shrink' : 'Expand'}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleExpand();
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d={isExpanded ? 'M9 4v5H4M15 20v-5h5M4 9l6-6M20 15l-6 6' : 'M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7'} />
                </svg>
              </button>
            )}
          </div>

          <div
            className="terminal-body"
            id="terminal-body"
            ref={terminalBodyRef}
            role="log"
            aria-live="polite"
            aria-atomic="false"
            aria-busy={isTyping}
            aria-label="Terminal output"
          >
            {history.map((item) => (
              <OutputLine
                key={item.id}
                id={item.id}
                content={item.content}
                isAnimated={item.isAnimated}
                isStreaming={item.isStreaming}
                onAnimationComplete={handleLineComplete}
              />
            ))}

            {showGame && <PongGame onExit={handleGameExit} />}

            {showDoom && <DoomOverlay onExit={handleDoomExit} />}

            {showSnake && <SnakeGame onExit={handleSnakeExit} />}

            {/* Touch-only quick commands: Tab-completion is desktop-only */}
            <CommandChips onRun={runCommand} disabled={isTyping || showGame} />

            <div className="input-line">
              <span className="prompt">{PROMPT}</span>
              <input
                ref={inputRef}
                type="text"
                value={inputVal}
                onChange={handleTyped}
                onKeyDown={handleKeyDown}
                disabled={showGame}
                placeholder={isTyping ? '' : hint}
                aria-label="Terminal command input"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                enterKeyHint="go"
                spellCheck="false"
                autoFocus={shouldFocus}
              />
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

export default Terminal;
