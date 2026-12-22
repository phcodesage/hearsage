/** Languages the speech model knows, by its own codes. */
const CODES =
  'en tl es zh hi ar pt fr de ja ko id ms vi th ru it tr pl nl uk sv cs el he ro hu da fi no sk bg hr sr sl lt lv et ca gl eu cy is mk sq bs az kk uz hy ka be ta te ml kn mr gu pa bn ur ne si fa sw af so ha yo sn ln am mg mt lb nn oc br fo ht jw su km lo my mn tt tg tk ps sd sa as bo ba haw mi yi la'.split(' ');

const names = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' });
  } catch {
    return null;
  }
})();

const OWN: Record<string, string> = { tl: 'Filipino', jw: 'Javanese', zh: 'Chinese', no: 'Norwegian', ba: 'Bashkir', bo: 'Tibetan' };
export const languageName = (code: string) => OWN[code] ?? names?.of(code) ?? code;

export const LANGUAGES = [
  ...['en', 'tl'].map((code) => ({ code, name: languageName(code) })),
  ...CODES.filter((c) => c !== 'en' && c !== 'tl')
    .map((code) => ({ code, name: languageName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name)),
];
