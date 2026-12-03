import { useState } from 'react';
import { useT } from '@drp/react-sdk';
import { shellMessages } from './messages';

type PasswordInputProps = {
  id: string;
  value: string;
  autoComplete: string;
  onChange: (value: string) => void;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  'aria-invalid'?: boolean;
};

const eye = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };

/** A password box, hidden by default, with an eye button that shows or hides what was typed. */
export function PasswordInput({ id, value, autoComplete, onChange, ...rest }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const t = useT(shellMessages);
  const label = visible ? t('password.hide') : t('password.show');
  return <div className="drp-password-field">
    <input id={id} className="drp-input" type={visible ? 'text' : 'password'} value={value} autoComplete={autoComplete} spellCheck={false} autoCapitalize="off" onChange={event => onChange(event.target.value)} {...rest} />
    <button type="button" className="drp-password-toggle" aria-label={label} title={label} aria-controls={id} aria-pressed={visible} onClick={() => setVisible(shown => !shown)}>
      {visible
        ? <svg {...eye}><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /><path d="M2.5 2.5l11 11" /></svg>
        : <svg {...eye}><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /></svg>}
    </button>
  </div>;
}
