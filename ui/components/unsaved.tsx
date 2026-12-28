import { Popover } from '@base-ui/react/popover';
import { useEffect, useRef, useState } from 'react';
import { Sheet, useSheet } from './sheet';
import { ChevronDown } from 'lucide-react';
import { Icon, type IconName } from './icons';
import { settingsPath, useProjects } from './model';
import { desktop } from './settings-desktop';
import { onCloud, usePanel } from './store';

type Issue = {key: string; icon: IconName; label: string; title: string; text: string; signIn?: boolean};

// A team edit saves to Oner Cloud or shows why it did not next to its form. This line names what
// stops edits from saving at all.
function useIssues(): Issue[] {
  const {warning, cloud} = useProjects();
  const lost = usePanel(state => state.lost);
  const issues: Issue[] = [];
  if (lost) issues.push(onCloud() ? {key:'lost', icon:'stopped', label:'No connection', title:'No connection to Oner',
    text:'Edits can’t save until your internet is back.'} :
    {key:'lost', icon:'stopped', label:'Oner isn’t running', title:'Oner isn’t running',
    text:'Edits can’t save until you start it again. ' + (desktop ? 'Quit Oner and open it.' : 'Run oner in a terminal.')});
  if (cloud === 'expired') issues.push({key:'expired', icon:'blocked', label:'Sign in again', signIn:true,
    title:'Your Oner Cloud session expired', text:'Team projects show again once you sign in.'});
  else if (warning) issues.push({key:'warning', icon:'alert', label:'Check projects', title:'Check your projects', text:warning,
    signIn:cloud === 'signed_out'});
  return issues;
}

export function Unsaved() {
  const issues = useIssues();
  const label = issues.length === 1 ? issues[0].label : issues.length ? issues.length + ' problems' : '';
  const [open, set] = useState(false), opener = useRef<HTMLButtonElement>(null), sheet = useSheet(open, () => opener.current);
  // The next problem does not open the list by itself.
  useEffect(() => { if (!label) set(false); }, [label]);
  const trigger = label ? <button type="button" className="unsaved" data-danger="" aria-label={label}>
        <Icon name={issues[0].icon} size={17}/>
        <span className="label">{label}</span>
        <span className="count" aria-hidden="true">{issues.length}</span>
        <ChevronDown size={14}/>
      </button> : null;
  const list = <ul>{issues.map(issue => <li key={issue.key}>
            <span className="art"><Icon name={issue.icon} size={20}/></span>
            <div>
              <span className="name">{issue.title}</span>
              <p>{issue.text}</p>
              {issue.signIn && <div className="remedies"><a href={settingsPath('cloud')}>Sign in</a></div>}
            </div>
          </li>)}</ul>
  return <>
    <span className="sr-only" role="status">{label}</span>
    {trigger && (sheet ? <Sheet label={label} trigger={trigger} button={opener} open={open} setOpen={set}><div className="unsaved-list">{list}</div></Sheet> : <Popover.Root>
      <Popover.Trigger ref={opener} render={trigger}/>
      <Popover.Portal><Popover.Positioner className="overlay" sideOffset={8} collisionPadding={12}>
        <Popover.Popup className="unsaved-list" aria-label={label}>{list}</Popover.Popup>
      </Popover.Positioner></Popover.Portal>
    </Popover.Root>)}
  </>;
}
