/**
 * "Red A1": which team, and with fixed pairs which of its pairs. Where there is no
 * room the team's name is cut off, never the pair, which is what tells one row
 * from the next.
 */
export default function PairLabel({
  team,
  pair,
  className = "",
}: {
  team: string;
  pair?: string | null;
  className?: string;
}) {
  return (
    <span className={`flex min-w-0 gap-1 ${className}`}>
      <span className="truncate">{team}</span>
      {pair ? <span className="shrink-0">{pair}</span> : null}
    </span>
  );
}
