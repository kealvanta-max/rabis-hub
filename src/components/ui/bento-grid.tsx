import { cn } from "@/lib/utils";

export const BentoGrid = ({
  className,
  children,
}: {
  className?: string;
  children?: React.ReactNode;
}) => {
  return (
    <div
      className={cn(
        "grid md:auto-rows-[18rem] grid-cols-1 md:grid-cols-3 gap-4 max-w-7xl mx-auto ",
        className
      )}
    >
      {children}
    </div>
  );
};

export const BentoGridItem = ({
  className,
  title,
  description,
  header,
  icon,
}: {
  className?: string;
  title?: string | React.ReactNode;
  description?: string | React.ReactNode;
  header?: React.ReactNode;
  icon?: React.ReactNode;
}) => {
  return (
    <div
      className={cn(
        /*
         * The card lifts and its border brightens with the same `hover-lift`
         * the rest of the page uses, instead of the generic `hover:shadow-xl`
         * that made these four tiles read differently from the pricing cards.
         * The inner row still slides two pixels on hover: that is the bento
         * grid's own idea and it survives because it moves content, not the card.
         */
        "row-span-1 rounded-3xl group/bento hover-lift hover-sheen transition-[transform,box-shadow,border-color] duration-200 shadow-input dark:shadow-none p-4 dark:bg-navy-light dark:border-white/[0.1] bg-white border border-transparent justify-between flex flex-col space-y-4",
        className
      )}
    >
      {header}
      <div className="group-hover/bento:translate-x-2 transition duration-200">
        {icon}
        <div className="font-display font-bold text-navy-dark dark:text-neutral-200 mb-2 mt-2">
          {title}
        </div>
        <div className="font-sans font-normal text-neutral-600 text-xs dark:text-neutral-300">
          {description}
        </div>
      </div>
    </div>
  );
};
