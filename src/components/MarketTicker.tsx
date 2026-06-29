import React, { useState, useEffect, useRef, useCallback } from "react";

/* ─── Types ─── */

export interface Stock {
  name: string;
  price: number;
  change: number;
  changePercent: number;
}

interface MarketTickerProps {
  stocks?: Stock[];
  className?: string;
  autoScrollSpeed?: number; // px per second
}

/* ─── Default Data ─── */

const FALLBACK_STOCKS: Stock[] = [
  { name: "Verizon Communications Inc.", price: 43.52, change: -3.01, changePercent: -6.49 },
  { name: "AT&T Inc.", price: 21.73, change: -0.99, changePercent: -4.34 },
  { name: "Texas Instruments Inc.", price: 276.83, change: -8.58, changePercent: -3.01 },
  { name: "CrowdStrike Holdings Inc.", price: 739.90, change: 38.89, changePercent: 5.54 },
  { name: "Honeywell International Inc.", price: 245.78, change: 2.35, changePercent: 0.97 },
  { name: "Apple Inc.", price: 283.70, change: -0.08, changePercent: -0.03 },
  { name: "Microsoft Corp.", price: 456.22, change: 3.45, changePercent: 0.76 },
  { name: "Amazon.com Inc.", price: 228.91, change: -1.23, changePercent: -0.54 },
  { name: "Alphabet Inc.", price: 182.45, change: 0.89, changePercent: 0.49 },
  { name: "Tesla Inc.", price: 248.50, change: -5.20, changePercent: -2.05 },
];

/* ─── Helpers ─── */

const formatPrice = (p: number) =>
  p >= 1000 ? p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : p.toFixed(2);

const formatChange = (c: number) =>
  (c >= 0 ? "+" : "") + c.toFixed(2);

const formatPercent = (p: number) =>
  (p >= 0 ? "+" : "") + p.toFixed(2) + "%";

/* ─── Component ─── */

const MarketTicker: React.FC<MarketTickerProps> = ({
  stocks = FALLBACK_STOCKS,
  className = "",
  autoScrollSpeed = 40,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isPaused, setIsPaused] = useState(false);
  const animationRef = useRef<number | null>(null);
  const scrollPosRef = useRef(0);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  /* ─── Auto-scroll animation ─── */
  const animate = useCallback(() => {
    if (!scrollRef.current || isPaused) {
      animationRef.current = requestAnimationFrame(animate);
      return;
    }
    const el = scrollRef.current;
    const maxScroll = el.scrollWidth - el.clientWidth;
    scrollPosRef.current += 0.5; // ~60fps → 30px/s at 0.5px/frame
    if (scrollPosRef.current >= maxScroll) {
      scrollPosRef.current = 0;
    }
    el.scrollLeft = scrollPosRef.current;
    animationRef.current = requestAnimationFrame(animate);
  }, [isPaused]);

  useEffect(() => {
    animationRef.current = requestAnimationFrame(animate);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [animate]);

  /* ─── Manual scroll ─── */
  const manualScroll = useCallback((dir: "left" | "right") => {
    if (!scrollRef.current) return;
    const el = scrollRef.current;
    const amount = 260;
    const target = dir === "left"
      ? Math.max(0, el.scrollLeft - amount)
      : Math.min(el.scrollWidth - el.clientWidth, el.scrollLeft + amount);
    el.scrollTo({ left: target, behavior: "smooth" });
    scrollPosRef.current = target;
  }, []);

  const handleScroll = useCallback(() => {
    if (!scrollRef.current) return;
    const el = scrollRef.current;
    scrollPosRef.current = el.scrollLeft;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 4);
  }, []);

  return (
    <div
      className={`flex items-center h-[42px] bg-white border-b border-gray-200 px-2 select-none ${className}`}
      style={{ fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif" }}
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      {/* ─── Left Chevron ─── */}
      <button
        className="flex items-center justify-center w-7 h-7 mr-1 text-gray-400 hover:text-gray-600 transition-colors flex-shrink-0 rounded hover:bg-gray-100"
        title="Settings"
        aria-label="Settings"
      >
        <span className="text-sm leading-none font-bold">⋁</span>
      </button>

      {/* ─── Ticker Items ─── */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 flex items-center gap-0 overflow-x-auto scrollbar-hide"
        style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
      >
        <div className="flex items-center gap-0 px-1">
          {stocks.map((stock, i) => {
            const isPositive = stock.change >= 0;
            const isNegative = stock.change < 0;
            const colorClass = isPositive ? "text-[#00873c]" : isNegative ? "text-[#cc0000]" : "text-gray-400";
            const arrow = isPositive ? "↑" : isNegative ? "↓" : "—";

            return (
              <React.Fragment key={i}>
                <div className="flex items-center gap-1.5 px-4 py-1 whitespace-nowrap text-[11px] leading-none flex-shrink-0">
                  <span className="font-bold text-black text-[11.5px]">{stock.name}</span>
                  <span className="font-semibold text-black">{formatPrice(stock.price)}</span>
                  <span className={`font-semibold ${colorClass}`}>
                    {arrow} {formatPercent(stock.changePercent)}
                  </span>
                </div>
                {i < stocks.length - 1 && (
                  <div className="w-px h-3 bg-gray-200 flex-shrink-0" />
                )}
              </React.Fragment>
            );
          })}

          {/* ─── Duplicate for seamless loop ─── */}
          {stocks.map((stock, i) => {
            const isPositive = stock.change >= 0;
            const isNegative = stock.change < 0;
            const colorClass = isPositive ? "text-[#00873c]" : isNegative ? "text-[#cc0000]" : "text-gray-400";
            const arrow = isPositive ? "↑" : isNegative ? "↓" : "—";

            return (
              <React.Fragment key={`dup-${i}`}>
                <div className="flex items-center gap-1.5 px-4 py-1 whitespace-nowrap text-[11px] leading-none flex-shrink-0">
                  <span className="font-bold text-black text-[11.5px]">{stock.name}</span>
                  <span className="font-semibold text-black">{formatPrice(stock.price)}</span>
                  <span className={`font-semibold ${colorClass}`}>
                    {arrow} {formatPercent(stock.changePercent)}
                  </span>
                </div>
                {i < stocks.length - 1 && (
                  <div className="w-px h-3 bg-gray-200 flex-shrink-0" />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* ─── Right Chevrons ─── */}
      <div className="flex items-center gap-0.5 ml-1 flex-shrink-0">
        <button
          onClick={() => manualScroll("left")}
          disabled={!canScrollLeft}
          className={`flex items-center justify-center w-7 h-7 rounded transition-colors text-sm leading-none font-bold
            ${canScrollLeft
              ? "text-gray-500 hover:text-gray-800 hover:bg-gray-100"
              : "text-gray-300 cursor-default"
            }`}
          aria-label="Scroll left"
        >
          ‹
        </button>
        <button
          onClick={() => manualScroll("right")}
          disabled={!canScrollRight}
          className={`flex items-center justify-center w-7 h-7 rounded transition-colors text-sm leading-none font-bold
            ${canScrollRight
              ? "text-gray-600 hover:text-gray-800 hover:bg-gray-100"
              : "text-gray-300 cursor-default"
            }`}
          aria-label="Scroll right"
        >
          ›
        </button>
      </div>
    </div>
  );
};

export { FALLBACK_STOCKS };
export type { Stock };
export default MarketTicker;
