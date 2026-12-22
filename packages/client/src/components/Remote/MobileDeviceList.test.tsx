import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MobileAccessState, MobileDevice } from '@vibisual/shared';
import { MobileDeviceList } from './MobileDeviceList.js';
import { confirmDialog } from '../../utils/appDialog.js';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: { time?: string }) => (values?.time ? `${key}=${values.time}` : key) }),
}));
vi.mock('../../utils/appDialog.js', () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('../../utils/localeTime.js', () => ({ formatLocaleTime: (at: number) => `t${at}` }));

const phone: MobileDevice = { id: 'a', label: 'iPhone · Safari', createdAt: 1, lastSeenAt: 2, connected: true };
const old: MobileDevice = { id: 'b', label: '', createdAt: null, lastSeenAt: null, connected: false };
const after = { devices: [] } as unknown as MobileAccessState;

let mobile: { revokeDevice: ReturnType<typeof vi.fn>; revokeAllDevices: ReturnType<typeof vi.fn> };
let view: ReactTestRenderer;
const onState = vi.fn();

function render(devices: MobileDevice[]): void {
  act(() => { view = create(<MobileDeviceList devices={devices} onState={onState} />); });
}
const text = (): string => JSON.stringify(view.toJSON());
const button = (label: string, index = 0) => view.root.findAll((n) => n.type === 'button' && ([] as ReactNode[]).concat(n.props.children as ReactNode).includes(label))[index]!;
const press = async (label: string, index = 0): Promise<void> => {
  await act(async () => { (button(label, index).props as { onClick: () => void }).onClick(); });
};

beforeEach(() => {
  mobile = { revokeDevice: vi.fn(async () => after), revokeAllDevices: vi.fn(async () => after) };
  vi.stubGlobal('window', { api: { mobile } });
});
afterEach(() => { act(() => view.unmount()); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('MobileDeviceList', () => {
  it('shows nothing while no device is paired', () => {
    render([]);
    expect(view.toJSON()).toBeNull();
  });

  it('tells devices apart by name and time and says so when it does not know', () => {
    render([phone, old]);
    expect(text()).toContain('iPhone · Safari');
    expect(text()).toContain('panel.mobileAccess.devices.first=t1');
    expect(text()).toContain('panel.mobileAccess.devices.last=t2');
    expect(text()).toContain('panel.mobileAccess.devices.unknownName');
    expect(text()).toContain('panel.mobileAccess.devices.first=panel.mobileAccess.devices.unknownTime');
    expect(text().split('panel.mobileAccess.devices.connected')).toHaveLength(2);
  });

  it('disconnects the device of the pressed row', async () => {
    render([phone, old]);
    await press('panel.mobileAccess.devices.revoke', 1);
    expect(mobile.revokeDevice).toHaveBeenCalledWith('b');
    expect(onState).toHaveBeenCalledWith(after);
  });

  it('asks before disconnecting all of them', async () => {
    render([phone, old]);
    vi.mocked(confirmDialog).mockResolvedValueOnce(false);
    await press('panel.mobileAccess.devices.revokeAll');
    expect(mobile.revokeAllDevices).not.toHaveBeenCalled();
    await press('panel.mobileAccess.devices.revokeAll');
    expect(mobile.revokeAllDevices).toHaveBeenCalledTimes(1);
  });

  it('says so when the disconnection could not be saved', async () => {
    mobile.revokeDevice.mockRejectedValueOnce(new Error('disk full'));
    render([phone]);
    await press('panel.mobileAccess.devices.revoke');
    expect(text()).toContain('panel.mobileAccess.devices.revokeFailed');
    expect(onState).not.toHaveBeenCalled();
  });
});
