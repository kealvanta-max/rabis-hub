import { ReactNode } from "react";

interface CardProps {
  children: ReactNode;
  className?: string;
  hover?: boolean;
}

export default function Card({ children, className = "", hover = false }: CardProps) {
  return (
    <div
      /*
       * `hover-lift` and `hover-sheen` are the card half of the hover language:
       * the card rises three pixels, its border brightens, and a soft emerald
       * highlight sits at its centre. The highlight does not follow the pointer
       * here because `Card` renders on the server and stays a server component;
       * the tracking version is `HoverFeedback` in `components/motion`.
       *
       * `transition-all` became a named list so a hover never animates layout:
       * only transform, border and background move.
       */
      className={`bg-white/[0.04] dark:bg-white/[0.04] backdrop-blur-sm border border-white/10 rounded-2xl p-6 ${
        hover
          ? "hover-lift hover-sheen hover:bg-white/[0.06] transition-[transform,border-color,background-color,box-shadow] duration-300 cursor-pointer"
          : ""
      } ${className}`}
    >
      {children}
    </div>
  );
}
