import { colorOf, initials } from '../util';

export function Avatar({ id, name, size = 26, title }: { id: number; name: string; size?: number; title?: string }) {
  return (
    <span className="avatar" style={{ width: size, height: size, background: colorOf(id), fontSize: size * 0.4 }} title={title ?? name} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
