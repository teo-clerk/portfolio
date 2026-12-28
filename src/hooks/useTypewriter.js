import { useEffect, useRef, useState } from 'react';
import { chunkEnd } from '../utils/typeChunk';

// Characters appended per tick, and the typing rate in characters per
// millisecond. Pacing is time-based rather than frame-based: yielding one
// animation frame per chunk would tie the speed to the refresh rate and, at
// 60Hz, type roughly four times slower than the original setTimeout version.
const CHARS_PER_TICK = 6;
const CHARS_PER_MS = 1.5;
// Structural nodes (elements, <br>) cost a little time so markup-heavy output
// still paces like typing rather than appearing instantly.
const STRUCTURE_COST = 3;

/**
 * Types HTML content into a container node-by-node.
 *
 * Two performance notes:
 *
 *  - Scrolling is coalesced to one write per animation frame. The previous
 *    version read `scrollHeight` (a layout-forcing read) after every 6
 *    characters, which for a ~2,000 character help screen meant ~330 forced
 *    synchronous reflows per command.
 *
 *  - Pacing uses rAF rather than `setTimeout(1)`. Nested timeouts are clamped
 *    to ~4ms after depth 5, so the old TYPE_SPEED of 1ms was never real.
 */
export const useTypewriter = (htmlContent, onComplete) => {
    const containerRef = useRef(null);
    const [isTyping, setIsTyping] = useState(true);
    const skipRef = useRef(false);

    // Held in a ref so a changing callback identity never restarts the animation.
    const onCompleteRef = useRef(onComplete);
    useEffect(() => {
        onCompleteRef.current = onComplete;
    }, [onComplete]);

    useEffect(() => {
        if (!containerRef.current || !htmlContent) return;

        const container = containerRef.current;
        container.innerHTML = '';

        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = htmlContent;

        let isCancelled = false;
        let scrollQueued = false;
        let scrollRaf = 0;

        // Only the newest line moves the view: a planet picked while the welcome
        // text is still typing prints below it and has its own place to show.
        const isNewestLine = () => !container.closest('.output-line')?.nextElementSibling?.matches('.output-line');

        const queueScroll = () => {
            if (scrollQueued || !isNewestLine()) return;
            scrollQueued = true;
            scrollRaf = requestAnimationFrame(() => {
                scrollQueued = false;
                const body = document.getElementById('terminal-body');
                if (body) body.scrollTop = body.scrollHeight;
            });
        };

        const nextFrame = () => new Promise((resolve) => {
            scrollRaf = requestAnimationFrame(resolve);
        });

        // Time-based budget. Each frame credits elapsed-time * CHARS_PER_MS,
        // and callers spend from it, so throughput is independent of frame
        // rate and the main thread is yielded to on every frame.
        let credit = 0;
        const spend = async (cost) => {
            while (credit < cost) {
                const started = performance.now();
                queueScroll();
                await nextFrame();
                if (isCancelled) return false;
                credit += (performance.now() - started) * CHARS_PER_MS;
            }
            credit -= cost;
            return true;
        };

        // Users who asked for reduced motion get the finished output at once.
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced) skipRef.current = true;

        const typeNode = async (node, parent) => {
            if (isCancelled) return;
            // Something newer is on screen: finish this line instead of growing above it.
            if (!isNewestLine()) skipRef.current = true;

            if (skipRef.current) {
                parent.appendChild(node.cloneNode(true));
                return;
            }

            if (node.nodeType === Node.TEXT_NODE) {
                const text = node.textContent;
                const textNode = document.createTextNode('');
                parent.appendChild(textNode);
                let i = 0;

                while (i < text.length) {
                    if (isCancelled) return;
                    if (skipRef.current) {
                        textNode.appendData(text.substring(i));
                        break;
                    }

                    const end = chunkEnd(text, i, CHARS_PER_TICK);
                    const chunk = text.substring(i, end);
                    if (!(await spend(chunk.length))) return;
                    textNode.appendData(chunk);
                    i = end;
                }
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                const el = node.cloneNode(false);
                parent.appendChild(el);

                // Large ASCII art is inserted wholesale rather than typed. Walking
                // it character-by-character used to freeze the browser.
                if (el.classList && el.classList.contains('ascii-art')) {
                    el.innerHTML = node.innerHTML;
                    await spend(STRUCTURE_COST);
                    return;
                }

                if (el.tagName === 'BR') {
                    await spend(STRUCTURE_COST);
                }

                for (const child of node.childNodes) {
                    await typeNode(child, el);
                }
            }
        };

        const startTyping = async () => {
            setIsTyping(true);
            if (!reduced) skipRef.current = false;

            for (const child of tempDiv.childNodes) {
                await typeNode(child, container);
            }

            if (isCancelled) return;
            queueScroll();
            setIsTyping(false);
            onCompleteRef.current?.();
        };

        startTyping();

        return () => {
            isCancelled = true;
            if (scrollRaf) cancelAnimationFrame(scrollRaf);
        };
    }, [htmlContent]);

    const skip = () => {
        skipRef.current = true;
    };

    return { containerRef, isTyping, skip };
};
