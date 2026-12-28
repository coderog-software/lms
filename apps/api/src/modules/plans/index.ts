import { Global, Module } from '@nestjs/common';
import { PlanReader } from './plan-reader.js';
import { PlansController } from './plans.controller.js';

@Global()
@Module({ controllers: [PlansController], providers: [PlanReader], exports: [PlanReader] })
export class PlansModule {}

export { type CurrentPlan, PlanReader } from './plan-reader.js';
