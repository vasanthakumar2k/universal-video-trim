export type TrimmerThemeName = 'dark' | 'light';

export type TrimmerColors = {
  background: string;
  surface: string;
  text: string;
  muted: string;
  dim: string;
  accent: string;
  accentText: string;
  danger: string;
};

export function getColors(theme: TrimmerThemeName, accent?: string): TrimmerColors {
  const a = accent ?? '#FFB800';
  return theme === 'light'
    ? {
        background: '#FFFFFF',
        surface: '#F1F2F4',
        text: '#121212',
        muted: '#6B6F76',
        dim: 'rgba(255,255,255,0.68)',
        accent: a,
        accentText: '#121212',
        danger: '#D93025',
      }
    : {
        background: '#000000',
        surface: '#17181A',
        text: '#FFFFFF',
        muted: '#A0A4AB',
        dim: 'rgba(0,0,0,0.62)',
        accent: a,
        accentText: '#121212',
        danger: '#FF6B5E',
      };
}

export type TrimmerLabels = {
  title: string;
  cancel: string;
  save: string;
  saving: string;
  start: string;
  end: string;
  selected: string;
  cancelTrim: string;
  loading: string;
  /** Shown while a remote URL downloads. */
  downloading: string;
  /** Shown while an array of clips is joined. */
  joining: string;
  error: string;
};

export const defaultLabels: TrimmerLabels = {
  title: 'Trim video',
  cancel: 'Cancel',
  save: 'Save',
  saving: 'Trimming…',
  start: 'Start',
  end: 'End',
  selected: 'Selected',
  cancelTrim: 'Stop',
  loading: 'Loading video…',
  downloading: 'Downloading…',
  joining: 'Joining clips…',
  error: 'Something went wrong',
};
