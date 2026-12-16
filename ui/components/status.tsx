import { useId } from 'react';
import { Icon } from './icons';

const inset = 'M5 13C5 10.1997 5 8.79961 5.54497 7.73005C6.02433 6.78924 6.78924 6.02433 7.73005 5.54497C8.79961 5 10.1997 5 13 5V5C15.8003 5 17.2004 5 18.27 5.54497C19.2108 6.02433 19.9757 6.78924 20.455 7.73005C21 8.79961 21 10.1997 21 13V13C21 15.8003 21 17.2004 20.455 18.27C19.9757 19.2108 19.2108 19.9757 18.27 20.455C17.2004 21 15.8003 21 13 21V21C10.1997 21 8.79961 21 7.73005 20.455C6.78924 19.9757 6.02433 19.2108 5.54497 18.27C5 17.2004 5 15.8003 5 13V13Z';
const outline = 'M1 13C1 10.2101 1 8.81513 1.30667 7.67063C2.13887 4.5648 4.5648 2.13887 7.67063 1.30667C8.81513 1 10.2101 1 13 1V1C15.7899 1 17.1849 1 18.3294 1.30667C21.4352 2.13887 23.8611 4.5648 24.6933 7.67063C25 8.81513 25 10.2101 25 13V13C25 15.7899 25 17.1849 24.6933 18.3294C23.8611 21.4352 21.4352 23.8611 18.3294 24.6933C17.1849 25 15.7899 25 13 25V25C10.2101 25 8.81513 25 7.67063 24.6933C4.5648 23.8611 2.13887 21.4352 1.30667 18.3294C1 17.1849 1 15.7899 1 13V13Z';
const border = 'M13 25V25C15.7899 25 17.1849 25 18.3294 24.6933C21.4352 23.8611 23.8611 21.4352 24.6933 18.3294C25 17.1849 25 15.7899 25 13V13C25 10.2101 25 8.81513 24.6933 7.67063C23.8611 4.5648 21.4352 2.13887 18.3294 1.30667C17.1849 1 15.7899 1 13 1V1C10.2101 1 8.81513 1 7.67063 1.30667C4.5648 2.13887 2.13887 4.5648 1.30667 7.67063C1 8.81513 1 10.2101 1 13V13C1 15.7899 1 17.1849 1.30667 18.3294C2.13887 21.4352 4.5648 23.8611 7.67063 24.6933C8.81513 25 10.2101 25 13 25Z';

type Artwork = { color: string; segment?: string; lines?: string[] };
const artwork = new Map<string, Artwork>([
  ['To do', { color: '#F38A19', segment: 'M5 22C5 18.7208 5 17.0812 5.81382 15.9189C6.1149 15.4889 6.48891 15.1149 6.91891 14.8138C8.08116 14 9.72077 14 13 14V14C16.2792 14 17.9188 14 19.0811 14.8138C19.5111 15.1149 19.8851 15.4889 20.1862 15.9189C21 17.0812 21 18.7208 21 22V22C21 25.2792 21 26.9188 20.1862 28.0811C19.8851 28.5111 19.5111 28.8851 19.0811 29.1862C17.9188 30 16.2792 30 13 30V30C9.72077 30 8.08116 30 6.91891 29.1862C6.48891 28.8851 6.1149 28.5111 5.81382 28.0811C5 26.9188 5 25.2792 5 22V22Z' }],
  ['In progress', { color: '#287BFA', segment: 'M5 18C5 14.7208 5 13.0812 5.81382 11.9189C6.1149 11.4889 6.48891 11.1149 6.91891 10.8138C8.08116 10 9.72077 10 13 10V10C16.2792 10 17.9188 10 19.0811 10.8138C19.5111 11.1149 19.8851 11.4889 20.1862 11.9189C21 13.0812 21 14.7208 21 18V18C21 21.2792 21 22.9188 20.1862 24.0811C19.8851 24.5111 19.5111 24.8851 19.0811 25.1862C17.9188 26 16.2792 26 13 26V26C9.72077 26 8.08116 26 6.91891 25.1862C6.48891 24.8851 6.1149 24.5111 5.81382 24.0811C5 22.9188 5 21.2792 5 18V18Z' }],
  ['In review', { color: '#0A9DB0', lines: ['M7.5 13C8.75 10.25 10.75 9 13 9C15.25 9 17.25 10.25 18.5 13C17.25 15.75 15.25 17 13 17C10.75 17 8.75 15.75 7.5 13Z', 'M13 13V13.0001'] }],
  ['Paused', { color: '#9060E9', lines: ['M11 10V16.5', 'M15 10V16.5'] }],
  ['Needs decision', { color: '#EC5173', lines: ['M13 9V13', 'M13 17V17.0001'] }],
  ['Done', { color: '#0DB37B', lines: ['M10 14L12 16.0792', 'M16.3956 10L12.3956 16.5'] }],
  ['Backlog', { color: '#858993' }],
  ['Canceled', { color: '#858993', lines: ['M10.5 10.5L15.4497 15.4497', 'M15.4497 10.5L10.5 15.4497'] }],
  ['Duplicate', { color: '#858993', lines: ['M16.25 11.25L9.75 11.25', 'M16.25 15.25L9.75 15.25'] }],
]);

const aliases = new Map([...artwork.keys()].map(label => [label.toLowerCase(), label]));
aliases.set('todo', 'To do');
aliases.set('completed', 'Done');
aliases.set('cancelled', 'Canceled');
aliases.set('snoozed', 'Paused');
aliases.set('help', 'Needs decision');

export const statusLabel = (value: string) => aliases.get(value.trim().toLowerCase()) ?? value;

export function statusOptions(current: string) {
  const labels = [...artwork.keys(), statusLabel(current)];
  return Object.fromEntries(labels.map(label => [label, label]));
}

export function Status({value, standalone = false}: {value: string; standalone?: boolean}) {
  const label = statusLabel(value);
  const id = useId();
  const art = artwork.get(label);
  const size = standalone ? 21 : 18;
  const props = standalone ? {role: 'img', 'aria-label': label} : {'aria-hidden': true};
  if (!art) return <span className="status-icon" {...props}><Icon name="unknown" size={size}/></span>;
  return <svg className="status-icon" {...props} width={size} height={size} viewBox="0 0 26 26" fill="none">
    <path d={inset} opacity={label === 'Done' ? 1 : 0.1} fill={art.color}/>
    {art.segment && <>
      <mask id={id + 'inset'} maskUnits="userSpaceOnUse" x="5" y="5" width="16" height="16">
        <path d={inset} fill="white"/>
      </mask>
      <path d={art.segment} mask={'url(#' + id + 'inset)'} fill={art.color}/>
    </>}
    <mask id={id}><path d={outline} fill="white"/></mask>
    <path d={border} strokeWidth="4" stroke={art.color} mask={'url(#' + id + ')'}/>
    {art.lines?.map(d => <path key={d} d={d} strokeWidth="2" strokeLinecap="round" stroke={label === 'Done' ? 'white' : art.color}/>)}
  </svg>;
}
