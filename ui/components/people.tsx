// Whose work is on screen: everyone's, or one person's. The same faces stand in the sidebar, and in the top bar while there is no sidebar.
import { useMemo, useSyncExternalStore } from 'react';
import { Pop, Tip } from './controls';
import { useDesk } from './desk';
import { Flyout } from './flyout';
import { others, place, placePath, useProjects } from './model';
import { Initial } from './rows';

export function useMedia(query: string) {
  const [watch, matches] = useMemo(() => {
    const media = matchMedia(query);
    return [(listener: () => void) => { media.addEventListener('change', listener); return () => media.removeEventListener('change', listener); }, () => media.matches];
  }, [query]);
  return useSyncExternalStore(watch, matches);
}

/** `bar` stands in the top bar, where a phone has room only for the person already picked. */
export function People({bar}: {bar?: boolean}) {
  const phone = useMedia('(max-width: 760px)');
  const {project, group, roster, workspace, workspaces, projects, account, me, personSuffix} = useProjects();
  const {isMe} = useDesk();
  const scopeOfList = project ?? group;
  const scopes = scopeOfList ? [scopeOfList.scope] : [...Object.keys(workspaces), ...(projects.some(p => !p.scope) ? [undefined] : [])];
  // A project shown to some has the work of those alone.
  const seen = project && others(project, workspace(project.scope));
  const list = scopes.flatMap(scope => roster(scope).flatMap(name => {
    if (seen && workspace(scope)?.writer !== name && !seen.some(m => m.name === name)) return [];
    // A local profile and its signed-in account represent one person. Namesakes in other teams do not.
    const self = name === me && name === account?.name;
    if (!scopeOfList && !scope && self) return [];
    const suffix = scopeOfList || self && scope === account?.scope ? undefined : personSuffix(name, scope);
    const team = suffix ? scope ?? 'local' : undefined;
    // An address without a team is the person's own face, not the same name in another team.
    const selected = name === place.person && (place.team ? (scope ?? 'local').startsWith(place.team) : !suffix || !self);
    const href = placePath({...place, person: selected ? undefined : name, team: selected ? undefined : team});
    return [{name, scope, href, selected, label: suffix ? name + ' · ' + suffix : name}];
  })).sort((a, b) => Number(isMe(b.name)) - Number(isMe(a.name)));
  if (list.length < 2 && !place.person) return null;
  if (place.person && !list.some(p => p.selected)) list.unshift({name: place.person, label: place.person, scope: undefined, selected: true, href: placePath({...place, person: undefined, team: undefined})});
  const face = ({name, scope, label, selected, href}: typeof list[number]) => <Tip key={label} label={selected ? 'Show everyone' : 'Only ' + label}>
    <a href={href} aria-label={'Only ' + label} aria-current={selected || undefined}><Initial name={name} scope={scope}/></a></Tip>;
  // The person on screen stays in sight when the list folds, in the place of its last face, so nothing beside them moves.
  const [most, first] = bar && phone ? [0, 0] : bar ? [5, 4] : [7, 6];
  const cut = first - Number(list.findIndex(p => p.selected) >= first), shown = list.filter(({selected}, at) => list.length <= most || at < cut || selected), rest = bar && phone ? [] : list.filter(entry => !shown.includes(entry));
  if (!shown.length) return null;
  const more = {label: 'More people', trigger: <button type="button" aria-label={rest.length + ' more people'}>+{rest.length}</button>, children: (close: () => void) => <div className="o-list" onClick={close}>{rest.map(({name, scope, label, href}) =>
    <a key={href} className="o-proj" href={href}><Initial name={name} scope={scope}/><span>{label}</span></a>)}</div>};
  return <div className="o-people" role="group" aria-label="Whose tasks">{shown.map(face)}{!!rest.length && (bar ? <Pop {...more}/> : <Flyout {...more} className="o-names"/>)}</div>;
}
