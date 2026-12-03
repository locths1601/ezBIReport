import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { LocaleProvider } from '@drp/react-sdk';
import { PasswordInput } from './password-input';

function Harness() {
  const [value, setValue] = useState('');
  return <><label htmlFor="pw">Password</label><PasswordInput id="pw" value={value} autoComplete="current-password" required onChange={setValue} /></>;
}

describe('PasswordInput', () => {
  it('hides the password by default and toggles it with a labelled button', () => {
    render(<Harness />);
    const input = screen.getByLabelText('Password') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'secret-value' } });
    expect(input.type).toBe('password');
    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle.getAttribute('type')).toBe('button');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle);
    expect(input.type).toBe('text');
    expect(input.value).toBe('secret-value');
    expect(screen.getByRole('button', { name: 'Hide password' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input.type).toBe('password');
  });

  it('labels the button in Vietnamese', () => {
    render(<LocaleProvider locale="vi"><Harness /></LocaleProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Hiện mật khẩu' }));
    expect(screen.getByRole('button', { name: 'Ẩn mật khẩu' })).toBeTruthy();
  });
});
