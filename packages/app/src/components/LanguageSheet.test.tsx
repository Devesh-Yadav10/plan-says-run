import { fireEvent, render, screen, within } from '@testing-library/react';
import type { Device } from '@plansays/text';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguageSheet } from './LanguageSheet';

afterEach(() => {
  vi.restoreAllMocks();
});

const show = (device: Device, choice: 'device' | 'en' | 'hu' = 'device') => {
  const onChange = vi.fn();
  const onClose = vi.fn();
  render(<LanguageSheet device={device} choice={choice} onChange={onChange} onClose={onClose} />);
  const sheet = within(screen.getByRole('dialog', { name: 'Language' }));
  const options = within(sheet.getByRole('group', { name: 'Language' })).getAllByRole('button');
  return { onChange, onClose, sheet, options };
};

it.each([
  ['iPhone', 'Same as phone'],
  ['android', 'Same as phone'],
  ['browser', 'Same as browser'],
] as const)(
  'offers the language of the device and each language by its own name (%s)',
  (device, same) => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['hu-HU']);
    const { options } = show(device);
    expect(options.map((o) => [o.textContent, o.getAttribute('aria-pressed')])).toEqual([
      [`${same}Magyar`, 'true'],
      ['English', 'false'],
      ['Magyar', 'false'],
      ['Deutsch', 'false'],
    ]);
  },
);

it('says each name in its own language to a screen reader', () => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['hu-HU']);
  const { sheet } = show('browser');
  const names = sheet.getAllByText('Magyar');
  expect(names.map((n) => n.closest('[lang]')?.getAttribute('lang'))).toEqual(['hu', 'hu']);
});

it('gives the choice and stays open until Done', () => {
  const { onChange, onClose, sheet, options } = show('browser', 'en');
  expect(options[1]?.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(sheet.getByRole('button', { name: 'Magyar' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('hu');
  fireEvent.click(sheet.getByRole('button', { name: /^Same as browser/ }));
  expect(onChange).toHaveBeenLastCalledWith('device');
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(sheet.getByRole('button', { name: 'Done' }));
  expect(onClose).toHaveBeenCalledOnce();
});
