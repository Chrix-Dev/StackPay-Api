import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  Headers as NestHeaders,
  HttpCode,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CombinedAuthGuard } from '../common/guards/combined-auth.guard';
import { LegacyPaymentsProxyGuard } from './guards/legacy-payments-proxy.guard';
import { PaymentsService } from './payments.service';
import { InitializePaymentDto, PaymentProviderEnum } from './dto/initialize-payment.dto';

@ApiTags('Payments')
@Controller('api/v1/payments')
export class PaymentsController {
  constructor(private paymentsService: PaymentsService) {}

  @Post('initialize')
  @ApiBearerAuth()
  @UseGuards(LegacyPaymentsProxyGuard, CombinedAuthGuard)
  initializePayment(@Req() req: any, @Body() dto: InitializePaymentDto) {
    return this.paymentsService.initializePayment(
      req.user.id,
      dto,
      req.user.keyEnvironment,
    );
  }

  @Get('verify/:reference')
  @ApiBearerAuth()
  @UseGuards(LegacyPaymentsProxyGuard, CombinedAuthGuard)
  verifyPayment(
    @Param('reference') reference: string,
    @Query('provider') provider?: PaymentProviderEnum,
  ) {
    return this.paymentsService.verifyPayment(reference, provider);
  }

  @Post('webhook')
  @HttpCode(200)
  handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @NestHeaders('x-paystack-signature') paystackSig: string | undefined,
    @NestHeaders('verif-hash') flutterwaveSig: string | undefined,
    @Query('provider') provider: string | undefined,
    @Body() payload: any,
  ) {
    const signature = provider === 'flutterwave' ? flutterwaveSig : paystackSig;
    return this.paymentsService.handleWebhook(
      signature,
      payload,
      provider,
      req.rawBody,
    );
  }

  @Get('providers')
  getProviders() {
    return {
      providers: [
        { name: 'paystack', default: true, description: 'Paystack payment gateway' },
        { name: 'flutterwave', default: false, description: 'Flutterwave payment gateway' },
      ],
    };
  }
}