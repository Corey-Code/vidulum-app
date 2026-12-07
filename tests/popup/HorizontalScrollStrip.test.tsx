import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ChakraProvider, Button } from '@chakra-ui/react';
import { HorizontalScrollStrip } from '@/popup/components/HorizontalScrollStrip';

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(global, 'ResizeObserver', {
    writable: true,
    configurable: true,
    value: ResizeObserverMock,
  });

  // jsdom lacks Pointer Event capture APIs used by the strip.
  if (!Element.prototype.setPointerCapture) {
    Element.prototype.setPointerCapture = function setPointerCapture() {};
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = function releasePointerCapture() {};
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = function hasPointerCapture() {
      return false;
    };
  }
});

function renderStrip(onChipClick = jest.fn()) {
  render(
    <ChakraProvider>
      <HorizontalScrollStrip>
        <Button onClick={onChipClick}>Base</Button>
      </HorizontalScrollStrip>
    </ChakraProvider>
  );
  return { onChipClick };
}

function getScroller() {
  const chip = screen.getByRole('button', { name: 'Base' });
  const scroller = screen.getByTestId('horizontal-scroll-strip');
  return { chip, scroller };
}

/** jsdom's pointer event init often drops clientX/pointerId; set them explicitly. */
function dispatchPointer(
  target: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  init: { button?: number; pointerId: number; clientX: number }
) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
  Object.defineProperties(event, {
    button: { value: init.button ?? 0 },
    pointerId: { value: init.pointerId },
    clientX: { value: init.clientX },
    clientY: { value: 0 },
    pointerType: { value: 'mouse' },
    isPrimary: { value: true },
  });
  fireEvent(target, event);
}

describe('HorizontalScrollStrip click vs drag', () => {
  it('lets a chip click through when the pointer does not drag', () => {
    const { onChipClick } = renderStrip();
    const { chip, scroller } = getScroller();
    const setPointerCapture = jest.fn();
    scroller.setPointerCapture = setPointerCapture;

    // Events on the chip bubble to the strip, matching real pointer interaction.
    dispatchPointer(chip, 'pointerdown', { pointerId: 1, clientX: 40 });
    dispatchPointer(chip, 'pointerup', { pointerId: 1, clientX: 42 });
    fireEvent.click(chip);

    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(onChipClick).toHaveBeenCalledTimes(1);
  });

  it('captures the pointer and suppresses chip clicks after a real drag', () => {
    const { onChipClick } = renderStrip();
    const { chip, scroller } = getScroller();
    const setPointerCapture = jest.fn();
    const hasPointerCapture = jest.fn().mockReturnValue(true);
    const releasePointerCapture = jest.fn();
    scroller.setPointerCapture = setPointerCapture;
    scroller.hasPointerCapture = hasPointerCapture;
    scroller.releasePointerCapture = releasePointerCapture;
    Object.defineProperty(scroller, 'scrollLeft', {
      configurable: true,
      writable: true,
      value: 0,
    });

    dispatchPointer(scroller, 'pointerdown', { pointerId: 1, clientX: 40 });
    dispatchPointer(scroller, 'pointermove', { pointerId: 1, clientX: 55 });
    expect(setPointerCapture).toHaveBeenCalledWith(1);

    dispatchPointer(scroller, 'pointerup', { pointerId: 1, clientX: 55 });
    fireEvent.click(chip);

    expect(onChipClick).not.toHaveBeenCalled();
    expect(releasePointerCapture).toHaveBeenCalledWith(1);
  });
});
