export function Card({
  title,
  description,
  children,
  dataTour,
  fill,
}: {
  title?: string;
  description?: string;
  children: React.ReactNode;
  dataTour?: string;
  // Stretch the content to the card's height (a chart in a card a row makes taller).
  fill?: boolean;
}) {
  return (
    <div
      // A card fits its content. In a page's main, h-full would stretch every card to the
      // page's height. Where cards in a row share the tallest one's height, the row does it:
      // a grid stretches its own cells, and a dashboard cell stretches the [data-card] inside.
      data-card=""
      data-tour={dataTour}
      className={`rounded-xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-6${fill ? " flex flex-col" : ""}`}
    >
      {title && <h2 className="text-base font-semibold text-zinc-900">{title}</h2>}
      {description && (
        <p className="mt-1 text-sm text-zinc-500">{description}</p>
      )}
      <div className={[title ? "mt-4" : "", fill ? "flex min-h-0 flex-1 flex-col" : ""].join(" ").trim() || undefined}>
        {children}
      </div>
    </div>
  );
}
