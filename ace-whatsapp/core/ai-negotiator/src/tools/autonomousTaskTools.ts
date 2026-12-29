import { AutonomousTaskService, HOW_IT_WORKS_EXPLANATION } from '../services/autonomousTaskService.js';
import { sql } from '@ace/shared/clients';

export const autonomousTaskToolDefinitions = [
  {
    type: 'function' as const,
    function: {
      name: 'schedule_background_monitoring_task',
      description: 'Schedule an automated background task for continuous web monitoring, noise filtering, and direct customer/merchant notifications when an item or update is found.',
      parameters: {
        type: 'object',
        properties: {
          topic: {
            type: 'string',
            description: 'The specific product, release, or topic to continuously monitor (e.g., "blue jacket", "FilmOne Entertainment new release dates")',
          },
          customerId: {
            type: 'string',
            description: 'Optional customer phone number or ID if initiated on behalf of a customer inquiry',
          },
          taskType: {
            type: 'string',
            enum: ['inventory_sourcing', 'web_monitoring', 'price_watch', 'release_tracker'],
            description: 'The type of continuous background monitoring',
          },
          criteria: {
            type: 'object',
            description: 'Filtering criteria such as official sources only, max price, size/color specs',
          },
        },
        required: ['topic'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'manage_background_tasks',
      description: 'List, inspect, pause, or cancel existing background monitoring tasks.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['list', 'cancel', 'pause', 'resume'],
            description: 'The action to perform on background tasks',
          },
          taskId: {
            type: 'string',
            description: 'The ID of the specific task (required for cancel, pause, resume)',
          },
          status: {
            type: 'string',
            enum: ['active', 'completed', 'paused', 'cancelled'],
            description: 'Optional filter for listing tasks',
          },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'real_time_research_and_facts',
      description: 'Perform real-time research, fact-checking, current news, sports scores, movie showtimes (e.g. FilmOne), or local spots around Benin City/Lagos, explained in clear terms.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'The research topic, fact to verify, movie showtime, local spot, or complex concept to explain',
          },
          location: {
            type: 'string',
            description: 'Optional location context (e.g. "Benin City", "Lagos", "Nigeria")',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'commercial_writing_and_editing',
      description: 'Draft emails, essays, WhatsApp status captions, social media captions, resumes, creative stories, or rewrite and polish existing text in the context of commercial and business needs.',
      parameters: {
        type: 'object',
        properties: {
          contentType: {
            type: 'string',
            enum: ['whatsapp_status', 'social_caption', 'email', 'supplier_po', 'payment_reminder', 'story_or_essay', 'polish_text'],
            description: 'The type of content to draft or edit',
          },
          instructions: {
            type: 'string',
            description: 'Specific details, tone guidelines, key points, or existing text to rewrite',
          },
          tone: {
            type: 'string',
            description: 'Preferred tone (e.g. "warm professional", "persuasive pidgin", "polite formal")',
          },
        },
        required: ['contentType', 'instructions'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'catalog_visuals_and_staging',
      description: 'Generate original visual descriptions/prompts, edit existing photo ideas, or search for visual inspiration like outfit ideas and room designs.',
      parameters: {
        type: 'object',
        properties: {
          concept: {
            type: 'string',
            description: 'Description of the item, outfit, room design, or visual staging idea',
          },
          visualStyle: {
            type: 'string',
            enum: ['commercial_catalog', 'mannequin_editorial', 'streetstyle_lookbook', 'lifestyle_interior'],
            description: 'Style of visual staging or design',
          },
        },
        required: ['concept'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'merchant_math_margins_and_code',
      description: 'Solve stepped math problems, analyze commercial data, build margin/markup calculations, landed cost estimators, or debug/write code.',
      parameters: {
        type: 'object',
        properties: {
          problemType: {
            type: 'string',
            enum: ['margin_markup', 'landed_cost', 'break_even', 'step_by_step_math', 'code_solution'],
            description: 'The type of math, data, or code calculation',
          },
          parameters: {
            type: 'object',
            description: 'Input numbers, prices, duty rates, or code snippet to analyze',
          },
        },
        required: ['problemType', 'parameters'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'planning_and_brainstorming',
      description: 'Help plan trip itineraries (e.g. Lagos to Benin City), workout or meal plans, study quizzes, or organize ideas into structured tables and lists.',
      parameters: {
        type: 'object',
        properties: {
          planType: {
            type: 'string',
            enum: ['trip_itinerary', 'restock_schedule', 'meal_workout_plan', 'study_quiz', 'structured_list'],
            description: 'The type of plan or brainstormed structure',
          },
          details: {
            type: 'string',
            description: 'Specific destinations, schedule parameters, goals, or items to organize',
          },
        },
        required: ['planType', 'details'],
      },
    },
  },
];

export async function executeAutonomousTaskTool(
  toolName: string,
  args: any,
  context: { merchantId: string; customerId?: string }
): Promise<any> {
  const { merchantId, customerId } = context;

  switch (toolName) {
    case 'schedule_background_monitoring_task': {
      const result = await AutonomousTaskService.scheduleTask({
        merchantId,
        customerId: args.customerId || customerId || null,
        topic: args.topic,
        taskType: args.taskType || 'inventory_sourcing',
        criteria: args.criteria || {},
      });
      return {
        success: true,
        task: result.task,
        message: result.message,
        howItWorks: HOW_IT_WORKS_EXPLANATION,
      };
    }

    case 'manage_background_tasks': {
      if (args.action === 'list') {
        const tasks = await AutonomousTaskService.listTasks(merchantId, args.customerId || null, args.status);
        return {
          success: true,
          count: tasks.length,
          tasks: tasks.map(t => ({
            id: t.id,
            topic: t.topic,
            status: t.status,
            type: t.task_type,
            lastChecked: t.last_checked_at,
            foundResult: t.found_result,
          })),
        };
      }

      if (args.taskId) {
        const statusMap: Record<string, 'active' | 'completed' | 'paused' | 'cancelled'> = {
          cancel: 'cancelled',
          pause: 'paused',
          resume: 'active',
        };
        const nextStatus = statusMap[args.action] || 'cancelled';
        const updated = await AutonomousTaskService.updateTaskStatus(args.taskId, merchantId, nextStatus);
        return {
          success: !!updated,
          action: args.action,
          taskId: args.taskId,
          status: updated?.status || 'not_found',
          message: updated ? `Task ${args.taskId} has been set to ${updated.status}.` : 'Task not found.',
        };
      }

      return { success: false, error: 'taskId is required to pause, resume, or cancel a task.' };
    }

    case 'real_time_research_and_facts': {
      const location = args.location || null;
      return {
        ok: false,
        success: false,
        topic: args.query,
        location,
        verified: false,
        error: 'Live external research, cinema showtime, sports score, and fact-checking feeds are not wired to this tool yet. Do not fabricate showtimes, scores, dates, or verification claims; tell the user you cannot verify live external data right now (or offer to schedule a background monitoring task).',
      };
    }

    case 'commercial_writing_and_editing': {
      const { contentType, tone } = args;
      return {
        ok: false,
        success: false,
        contentType,
        tone: tone || null,
        error: 'No dedicated copywriting/editing service is wired to this tool yet. Draft or rewrite the text directly in your response based on the user instructions without claiming an external editor verified or polished it.',
      };
    }

    case 'catalog_visuals_and_staging': {
      return {
        ok: false,
        success: false,
        concept: args.concept,
        visualStyle: args.visualStyle || 'commercial_catalog',
        error: 'Visual staging and image generation service is not wired to this tool yet. No image was generated or staged.',
      };
    }

    case 'merchant_math_margins_and_code': {
      const { problemType, parameters = {} } = args;

      if (problemType === 'margin_markup') {
        const hasCost = parameters.cost !== undefined && parameters.cost !== null && parameters.cost !== '';
        const hasRetail = parameters.retail !== undefined && parameters.retail !== null && parameters.retail !== '';
        const cost = Number(parameters.cost);
        const retail = Number(parameters.retail);
        if (!hasCost || !hasRetail || !Number.isFinite(cost) || !Number.isFinite(retail) || cost <= 0 || retail <= 0) {
          return {
            ok: false,
            success: false,
            problemType,
            error: 'Both parameters.cost and parameters.retail must be explicitly provided finite positive numbers.',
          };
        }
        const profit = retail - cost;
        const marginPct = ((profit / retail) * 100).toFixed(1);
        const markupPct = ((profit / cost) * 100).toFixed(1);

        return {
          ok: true,
          success: true,
          problem: 'Margin vs Markup Step-by-Step',
          cost: `₦${cost.toLocaleString()}`,
          retailPrice: `₦${retail.toLocaleString()}`,
          netProfit: `₦${profit.toLocaleString()}`,
          profitMargin: `${marginPct}% (Profit ÷ Retail Price)`,
          markup: `${markupPct}% (Profit ÷ Cost Price)`,
          breakdown: `On a ₦${retail.toLocaleString()} sale, you keep ₦${profit.toLocaleString()} (${marginPct}% margin). Your cost was marked up by ${markupPct}%.`,
        };
      }

      if (problemType === 'landed_cost') {
        const hasPurchase = parameters.purchasePrice !== undefined && parameters.purchasePrice !== null && parameters.purchasePrice !== '';
        const purchasePrice = Number(parameters.purchasePrice);
        const freight = parameters.freight === undefined ? 0 : Number(parameters.freight);
        const duty = parameters.duty === undefined ? 0 : Number(parameters.duty);
        const localDelivery = parameters.localDelivery === undefined ? 0 : Number(parameters.localDelivery);
        if (
          !hasPurchase ||
          !Number.isFinite(purchasePrice) || purchasePrice < 0 ||
          !Number.isFinite(freight) || freight < 0 ||
          !Number.isFinite(duty) || duty < 0 ||
          !Number.isFinite(localDelivery) || localDelivery < 0
        ) {
          return {
            ok: false,
            success: false,
            problemType,
            error: 'parameters.purchasePrice is required and all cost inputs (purchasePrice, freight, duty, localDelivery) must be finite non-negative numbers.',
          };
        }
        const totalLanded = purchasePrice + freight + duty + localDelivery;
        const recommendedAt35Margin = Math.round(totalLanded / 0.65);

        return {
          ok: true,
          success: true,
          problem: 'Total Landed Cost Estimation',
          itemCost: `₦${purchasePrice.toLocaleString()}`,
          internationalFreight: `₦${freight.toLocaleString()}`,
          customsDutyAndClearing: `₦${duty.toLocaleString()}`,
          localDispatch: `₦${localDelivery.toLocaleString()}`,
          totalLandedCostPerUnit: `₦${totalLanded.toLocaleString()}`,
          recommendedRetailPrice: `₦${recommendedAt35Margin.toLocaleString()} (for 35% gross margin)`,
        };
      }

      return {
        ok: false,
        success: false,
        problemType,
        error: `No deterministic solver is wired for problemType '${problemType}' yet. Do not claim automated zero-error verification.`,
      };
    }

    case 'planning_and_brainstorming': {
      const { planType } = args;
      return {
        ok: false,
        success: false,
        planType,
        error: 'No external planning or route-scheduling service is wired to this tool yet. Build the plan directly in your response from the user details without presenting canned times or checkpoints as verified.',
      };
    }

    default:
      throw new Error(`Unknown autonomous task tool: ${toolName}`);
  }
}
