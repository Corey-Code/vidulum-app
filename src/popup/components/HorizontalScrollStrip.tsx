/**
 * Isolates horizontal scrolling to a strip: drag-to-scroll + ›/‹ hover affordances.
 * Parent layout should stay overflow-x locked; only this strip scrolls.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, IconButton } from '@chakra-ui/react';
import { ChevronLeftIcon, ChevronRightIcon } from '@chakra-ui/icons';

export interface HorizontalScrollStripProps {
  children: React.ReactNode;
  /** Extra bottom padding inside the scrollport (e.g. for chip rows). */
  pb?: number | string;
  /** Max height of the scrollport. */
  maxH?: number | string;
  /** Right padding so content clears the › button. */
  endPad?: number | string;
}

const HOVER_SCROLL_PX_PER_FRAME = 6;

export function HorizontalScrollStrip({
  children,
  pb = 0,
  maxH,
  endPad = 10,
}: HorizontalScrollStripProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const dragPointerId = useRef<number | null>(null);
  const dragStartX = useRef(0);
  const dragStartScroll = useRef(0);
  const dragMoved = useRef(false);
  const suppressClickUntil = useRef(0);
  const hoverRaf = useRef<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const updateOverflow = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(maxScroll > 1 && el.scrollLeft < maxScroll - 1);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;

    updateOverflow();
    el.addEventListener('scroll', updateOverflow, { passive: true });

    const ro = new ResizeObserver(() => updateOverflow());
    ro.observe(el);
    if (el.firstElementChild) {
      ro.observe(el.firstElementChild);
    }

    return () => {
      el.removeEventListener('scroll', updateOverflow);
      ro.disconnect();
      if (hoverRaf.current !== null) {
        cancelAnimationFrame(hoverRaf.current);
        hoverRaf.current = null;
      }
    };
  }, [updateOverflow]);

  const stopHoverScroll = useCallback(() => {
    if (hoverRaf.current !== null) {
      cancelAnimationFrame(hoverRaf.current);
      hoverRaf.current = null;
    }
  }, []);

  const startHoverScroll = useCallback(
    (direction: 1 | -1) => {
      stopHoverScroll();
      const tick = () => {
        const el = scrollerRef.current;
        if (!el) return;
        el.scrollLeft += direction * HOVER_SCROLL_PX_PER_FRAME;
        updateOverflow();
        hoverRaf.current = requestAnimationFrame(tick);
      };
      hoverRaf.current = requestAnimationFrame(tick);
    },
    [stopHoverScroll, updateOverflow]
  );

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const el = scrollerRef.current;
    if (!el) return;
    dragPointerId.current = event.pointerId;
    dragStartX.current = event.clientX;
    dragStartScroll.current = el.scrollLeft;
    dragMoved.current = false;
    setIsDragging(false);
    // Defer capture until the drag threshold is crossed so a plain click
    // still reaches child tabs/chips (immediate capture retargets click to the strip).
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointerId.current !== event.pointerId) return;
    const el = scrollerRef.current;
    if (!el) return;
    const dx = event.clientX - dragStartX.current;
    if (Math.abs(dx) > 4 && !dragMoved.current) {
      dragMoved.current = true;
      setIsDragging(true);
      if (typeof el.setPointerCapture === 'function') {
        el.setPointerCapture(event.pointerId);
      }
      // Blur focused tab so Chakra doesn't keep selection mid-drag.
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }
    if (dragMoved.current) {
      el.scrollLeft = dragStartScroll.current - dx;
    }
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragPointerId.current !== event.pointerId) return;
    const el = scrollerRef.current;
    if (el && typeof el.hasPointerCapture === 'function' && el.hasPointerCapture(event.pointerId)) {
      el.releasePointerCapture(event.pointerId);
    }
    dragPointerId.current = null;
    if (dragMoved.current) {
      suppressClickUntil.current = Date.now() + 400;
    }
    setIsDragging(false);
  };

  const onClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    // Suppress tab/chip clicks that were really a drag.
    if (dragMoved.current || Date.now() < suppressClickUntil.current) {
      event.preventDefault();
      event.stopPropagation();
      dragMoved.current = false;
    }
  };

  return (
    <Box position="relative" maxW="100%" w="100%" overflow="hidden">
      {canScrollLeft && (
        <Box
          position="absolute"
          left={0}
          top={0}
          bottom={0}
          w="36px"
          zIndex={2}
          display="flex"
          alignItems="center"
          justifyContent="flex-start"
          bg="linear-gradient(to right, #0a0a0a 35%, transparent)"
          onMouseEnter={() => startHoverScroll(-1)}
          onMouseLeave={stopHoverScroll}
        >
          <IconButton
            aria-label="Scroll tabs left"
            icon={<ChevronLeftIcon />}
            size="xs"
            variant="ghost"
            color="gray.400"
            minW="24px"
            h="24px"
            fontSize="md"
            _hover={{ color: 'white', bg: 'whiteAlpha.100' }}
            onClick={() => {
              const el = scrollerRef.current;
              if (el) el.scrollBy({ left: -120, behavior: 'smooth' });
            }}
          />
        </Box>
      )}

      <Box
        ref={scrollerRef}
        data-testid="horizontal-scroll-strip"
        overflowX="auto"
        overflowY="hidden"
        maxW="100%"
        maxH={maxH}
        pb={pb}
        pr={endPad}
        pl={canScrollLeft ? 6 : 0}
        cursor={isDragging ? 'grabbing' : 'grab'}
        userSelect="none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={onClickCapture}
        css={{
          scrollbarWidth: 'none',
          msOverflowStyle: 'none',
          '&::-webkit-scrollbar': { display: 'none' },
          touchAction: 'pan-y',
          overscrollBehaviorX: 'contain',
          // While dragging, ignore pointer targets inside so Tabs don't activate.
          ...(isDragging
            ? {
                '& > *': {
                  pointerEvents: 'none',
                },
              }
            : {}),
        }}
      >
        {children}
      </Box>

      {canScrollRight && (
        <Box
          position="absolute"
          right={0}
          top={0}
          bottom={0}
          w="36px"
          zIndex={2}
          display="flex"
          alignItems="center"
          justifyContent="flex-end"
          bg="linear-gradient(to left, #0a0a0a 35%, transparent)"
          onMouseEnter={() => startHoverScroll(1)}
          onMouseLeave={stopHoverScroll}
        >
          <IconButton
            aria-label="Scroll tabs right"
            icon={<ChevronRightIcon />}
            size="xs"
            variant="ghost"
            color="gray.400"
            minW="24px"
            h="24px"
            fontSize="md"
            _hover={{ color: 'white', bg: 'whiteAlpha.100' }}
            onClick={() => {
              const el = scrollerRef.current;
              if (el) el.scrollBy({ left: 120, behavior: 'smooth' });
            }}
          />
        </Box>
      )}
    </Box>
  );
}
