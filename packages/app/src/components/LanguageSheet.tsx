import { LANGUAGE_NAMES, OFFERED } from '@plansays/text';
import type { Device } from '@plansays/text';
import { languageOf } from '../lib/language';
import type { LanguageChoice } from '../lib/language';
import { useText } from '../lib/text';
import { ChoiceGroup, ChoiceRow } from '../screens/setup/ChoiceRow';
import { SheetForm } from './SheetForm';
import { Button } from './ui/Button';

// The app changes behind the sheet with each tap, and so does the sheet
export function LanguageSheet({
  device,
  choice,
  onChange,
  onClose,
}: {
  device: Device;
  choice: LanguageChoice;
  onChange(choice: LanguageChoice): void;
  onClose(): void;
}) {
  const { settings, shared } = useText();
  const { label, sameAs } = settings.language;
  const own = languageOf('device');
  return (
    <SheetForm
      title={label}
      onClose={onClose}
      actions={
        <Button kind="quiet" onClick={onClose}>
          {shared.done}
        </Button>
      }
    >
      <ChoiceGroup label={label} hideLabel>
        <ChoiceRow
          label={sameAs[device]}
          detail={<span lang={own}>{LANGUAGE_NAMES[own]}</span>}
          selected={choice === 'device'}
          onSelect={() => onChange('device')}
        />
        {OFFERED.map((language) => (
          <ChoiceRow
            key={language}
            label={LANGUAGE_NAMES[language]}
            lang={language}
            selected={choice === language}
            onSelect={() => onChange(language)}
          />
        ))}
      </ChoiceGroup>
    </SheetForm>
  );
}
