import { WebhookProcessor } from '../webhook.processor';
import { WebhooksService } from '../webhooks.service';

describe('WebhookProcessor retry behavior', () => {
  const mockWebhooksService = {
    deliverWebhookById: jest.fn(),
    deliverWebhook: jest.fn(),
  } as unknown as WebhooksService;

  let processor: WebhookProcessor;

  beforeEach(() => {
    jest.clearAllMocks();
    processor = new WebhookProcessor(mockWebhooksService);
  });

  it('should throw when delivery fails so Bull schedules exponential retries', async () => {
    (mockWebhooksService.deliverWebhookById as jest.Mock).mockResolvedValue(false);

    const job: any = {
      attemptsMade: 0,
      data: {
        webhookId: 'wh_1',
        deliveryId: 'del_1',
        payload: { event: 'test.event' },
      },
    };

    await expect(processor.handleDelivery(job)).rejects.toThrow(
      'Webhook delivery failed for deliveryId=del_1 (attempt 1)',
    );
    expect(mockWebhooksService.deliverWebhookById).toHaveBeenCalledWith(
      'wh_1',
      { event: 'test.event' },
      'del_1',
      1,
    );
  });

  it('should resolve cleanly when delivery succeeds', async () => {
    (mockWebhooksService.deliverWebhookById as jest.Mock).mockResolvedValue(true);

    const job: any = {
      attemptsMade: 1,
      data: {
        webhookId: 'wh_1',
        deliveryId: 'del_2',
        payload: { event: 'test.event' },
      },
    };

    await expect(processor.handleDelivery(job)).resolves.toBeUndefined();
    expect(mockWebhooksService.deliverWebhookById).toHaveBeenCalledWith(
      'wh_1',
      { event: 'test.event' },
      'del_2',
      2,
    );
  });
});
