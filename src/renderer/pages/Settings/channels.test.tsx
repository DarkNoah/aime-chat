import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Channels from './channels';

jest.mock('@/renderer/hooks/use-title', () => ({
  useHeader: () => ({ setTitle: jest.fn() }),
}));
jest.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock('@/renderer/components/ui/scroll-area', () => ({
  ScrollArea: ({ children }: any) => <div>{children}</div>,
}));
jest.mock('@/renderer/components/chat-ui/chat-model-select', () => ({
  ChatModelSelect: ({ value, onChange }: any) => (
    <select
      aria-label="model"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Default</option>
      <option value="p/old">Old</option>
      <option value="p/new">New</option>
    </select>
  ),
}));

it.each(['p/new', ''])(
  'edits the existing Weixin model to "%s" without changing projects',
  async (modelId) => {
    const channel = {
      id: 'wx',
      name: 'Weixin',
      type: 'weixin',
      status: 'error',
      enabled: true,
      autoStart: true,
      config: { currentProjectId: 'project', modelId: 'p/old' },
    };
    const save = jest.fn().mockResolvedValue(channel);
    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: {
        channels: {
          getList: async () => [channel],
          get: async () => channel,
          save,
        },
        projects: {
          getList: async () => ({
            items: [{ id: 'project', title: 'Project' }],
          }),
        },
        ipcRenderer: { on: () => () => {} },
      },
    });
    render(<Channels />);
    fireEvent.click(await screen.findByText('common.edit'));
    const select = (await screen.findByLabelText('model')) as HTMLSelectElement;
    expect(select.value).toBe('p/old');
    if (modelId) fireEvent.change(select, { target: { value: modelId } });
    else fireEvent.click(screen.getByText('channels.follow_defaults'));
    fireEvent.click(screen.getByText('common.save'));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'wx',
          type: 'weixin',
          config: expect.objectContaining({
            modelId,
            currentProjectId: 'project',
          }),
        }),
      ),
    );
  },
);
