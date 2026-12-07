export type ActionEmailInput = {
  preheader: string;
  heading: string;
  paragraphs: string[];
  buttonLabel?: string;
  url?: string;
  footnote?: string;
  webUrl?: string;
  details?: string;
};

export type RenderedEmail = { subject: string; text: string; html: string };
