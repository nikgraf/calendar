import type { CalendarViewKind } from '@calendar/app-state';
import { Button } from '../ui/Button.tsx';
import { IconButton } from '../ui/IconButton.tsx';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ListCheckIcon,
  PlusIcon,
  SearchIcon,
  SidebarIcon,
} from '../ui/icons.tsx';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';

const VIEWS: ReadonlyArray<{ label: string; value: 'day' | 'month' | 'week' }> = [
  { label: 'Day', value: 'day' },
  { label: 'Week', value: 'week' },
  { label: 'Month', value: 'month' },
];

/**
 * The window's one toolbar: the drag region under the traffic lights,
 * the sidebar's toggle at its left end, the period title, then on the
 * right ‹ Today ›, the view switcher, search (⌘F, in the side panel), New
 * (⌘N, or ⌘K straight into its quick-add field) and Today's toggle at its
 * right end, over the column it moves. Nothing follows the title before
 * the spacer: a title that grows or shrinks ("July" → "August") never
 * moves a button from under the pointer that just stepped. Both toggles
 * show their state by the column itself, not a pressed fill. Everything
 * else lives in the sidebar, the side panel or Today.
 */
export function Toolbar({
  onNew,
  onSearch,
  onStep,
  onSwitchView,
  onToday,
  onToggleSidebar,
  onToggleToday,
  searchActive,
  sidebarCollapsed,
  title,
  todayShown,
  view,
}: {
  onNew: () => void;
  /** Opens the search panel, or closes it when it is open. */
  onSearch: () => void;
  onStep: (direction: 1 | -1) => void;
  onSwitchView: (view: 'day' | 'month' | 'week') => void;
  onToday: () => void;
  onToggleSidebar: () => void;
  /** Today, shown or hidden, whatever the side panel holds (`todayColumn.ts`). */
  onToggleToday: () => void;
  /** The panel shows search or a result opened from it. */
  searchActive: boolean;
  sidebarCollapsed: boolean;
  title: string;
  todayShown: boolean;
  view: CalendarViewKind;
}) {
  const noDrag: React.CSSProperties = { WebkitAppRegion: 'no-drag' };
  const unit = view === 'month' ? 'month' : view === 'day' ? 'day' : 'week';
  return (
    <header
      className="relative flex h-13 shrink-0 items-center gap-3 border-b border-hairline bg-surface-subtle pr-3.5 pl-[78px]"
      style={{ WebkitAppRegion: 'drag' }}
    >
      <IconButton
        data-testid="sidebar-toggle"
        label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
        onClick={onToggleSidebar}
        style={noDrag}
      >
        <SidebarIcon />
      </IconButton>
      <h1
        className="min-w-0 truncate text-[17px] font-semibold tracking-tight"
        data-testid="toolbar-title"
      >
        {title}
      </h1>
      <div className="flex-1" />
      <div className="flex items-center gap-0.5" style={noDrag}>
        <IconButton
          data-testid="nav-prev"
          label={`Previous ${unit}`}
          onClick={() => onStep(-1)}
          size="sm"
        >
          <ChevronLeftIcon />
        </IconButton>
        <Button data-testid="today" onClick={onToday} size="sm">
          Today
        </Button>
        <IconButton
          data-testid="nav-next"
          label={`Next ${unit}`}
          onClick={() => onStep(1)}
          size="sm"
        >
          <ChevronRightIcon />
        </IconButton>
      </div>
      <div style={noDrag}>
        <SegmentedControl
          label="View"
          onChange={onSwitchView}
          options={VIEWS.map((option) => ({
            label: option.label,
            testId: `view-${option.value}`,
            value: option.value,
          }))}
          size="sm"
          value={view === 'day' || view === 'month' ? view : 'week'}
        />
      </div>
      <IconButton
        active={searchActive}
        data-testid="search-toggle"
        label="Search (⌘F)"
        onClick={onSearch}
        style={noDrag}
      >
        <SearchIcon />
      </IconButton>
      <Button
        aria-label="New event"
        data-testid="new-event"
        onClick={onNew}
        style={noDrag}
        variant="primary"
      >
        <PlusIcon />
        New
      </Button>
      <IconButton
        data-testid="panel-toggle"
        label={todayShown ? 'Hide Today' : 'Show Today'}
        onClick={onToggleToday}
        style={noDrag}
      >
        <ListCheckIcon />
      </IconButton>
    </header>
  );
}
