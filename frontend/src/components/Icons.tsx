// Keep the interface icons self-contained, including in development builds.
function icon(d: string) {
  return function Icon({ size = 24, className }: { size?: number; className?: string }) {
    return (
      <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" className={className}
        fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d={d} />
      </svg>
    );
  };
}

const circle = 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z';
export const CheckCircle2 = icon(circle + ' M7.5 12l3 3 6-6');
export const Clock3 = icon(circle + ' M12 6v6l4 2');
export const ArrowDownLeft = icon('M19 5 5 19m0-12v12h12');
export const ArrowUpRight = icon('M5 19 19 5M7 5h12v12');
export const ArrowDownToLine = icon('M12 3v13m-6-6 6 6 6-6M4 21h16');
export const Check = icon('M3 12l6 6L21 6');
export const Copy = icon('M9 8h11v13H9zM15 5V3H4v13h2');
export const Download = icon('M12 2v14m-5-5 5 5 5-5M3 15v6h18v-6');
export const FileText = icon('M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 5h6');
export const LockKeyhole = icon('M4 10h16v11H4zM7 10V7a5 5 0 0 1 10 0v3M12 14v3');
export const Moon = icon('M21.5 14.2A10 10 0 0 1 9.8 2.5 10 10 0 1 0 21.5 14.2Z');
export const Plus = icon('M12 4v16M4 12h16');
export const Radio = icon('M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M8 8a6 6 0 0 0 0 8M16 8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14');
export const ShieldCheck = icon('M12 2 3 6v5q0 7 9 11 9-4 9-11V6ZM8 12l3 3 5-6');
export const Sun = icon('M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M20 4l-1.5 1.5m-13 13L4 20');
export const Trash2 = icon('M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7');
