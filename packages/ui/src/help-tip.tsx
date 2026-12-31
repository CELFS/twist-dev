import { CircleAlert } from 'lucide-react';
import { IconButton } from './controls';

export function HelpTip({ label }: { label: string }) {
  return <IconButton label={label} className="icon-button shrink-0" tipClassName="help-tip">
    <CircleAlert size={15} aria-hidden />
  </IconButton>;
}
