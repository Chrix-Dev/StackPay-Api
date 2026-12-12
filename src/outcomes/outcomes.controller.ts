import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Headers as NestHeaders,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CombinedAuthGuard } from '../common/guards/combined-auth.guard';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard';
import { OutcomesService } from './outcomes.service';
import { ReportOutcomeDto } from './dto/report-outcome.dto';
import { RegisterExpectedPaymentDto } from './dto/register-expected-payment.dto';

@ApiTags('Outcomes & Expected Payments')
@ApiBearerAuth()
@UseGuards(CombinedAuthGuard, WorkspaceGuard)
@Controller('api/v1')
export class OutcomesController {
  constructor(private readonly outcomesService: OutcomesService) {}

  @Post('outcomes')
  reportOutcome(
    @Req() req: any,
    @Body() dto: ReportOutcomeDto,
    @NestHeaders('idempotency-key') idempotencyHeader?: string,
  ) {
    return this.outcomesService.reportOutcome(req.workspace.id, dto, {
      idempotencyHeader,
      apiKeyEnvironment: req.user.keyEnvironment,
    });
  }

  @Get('outcomes')
  listOutcomes(@Req() req: any, @Query('reference') reference?: string) {
    return this.outcomesService.listOutcomes(req.workspace.id, reference);
  }

  @Post('expected-payments')
  registerExpectedPayment(
    @Req() req: any,
    @Body() dto: RegisterExpectedPaymentDto,
  ) {
    return this.outcomesService.registerExpectedPayment(req.workspace.id, dto, {
      apiKeyEnvironment: req.user.keyEnvironment,
    });
  }

  @Get('expected-payments')
  listExpectedPayments(
    @Req() req: any,
    @Query('reference') reference?: string,
  ) {
    return this.outcomesService.listExpectedPayments(req.workspace.id, reference);
  }
}
