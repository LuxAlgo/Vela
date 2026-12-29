import { registerSidePanel } from '../src/widget/contributions';
import { captureVantageContext, analyzeVantageContext, buildSupportResistancePlan, VantageDrawingController } from '../src/vantage';
import { createAiConversation } from '@luxalgo/vela-ui/ai-conversation';
import { createAiMessage } from '@luxalgo/vela-ui/ai-message';
import { createAiPromptInput } from '@luxalgo/vela-ui/ai-prompt-input';
import { createAiResponse } from '@luxalgo/vela-ui/ai-response';

function button(label: string, onClick: () => void): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    el.style.marginRight = '8px';
    el.style.padding = '6px 10px';
    el.addEventListener('click', onClick);
    return el;
}

export function registerVantageAiDemo(): () => void {
    return registerSidePanel({
        id: 'vantage.ai',
        title: 'VANTAGE AI',
        icon: 'sparkles',
        placement: 'column',
        width: 380,
        resizable: true,
        minWidth: 320,
        maxWidth: 520,
        overlay: false,
        mount(ctx, body) {
            body.style.display = 'flex';
            body.style.flexDirection = 'column';
            body.style.minHeight = '0';
            body.style.padding = '12px';

            const conversation = createAiConversation({
                label: 'VANTAGE AI demo',
                empty: { title: 'VANTAGE AI demo', description: 'Ask for a chart summary or support and resistance preview.' },
            });
            conversation.el.style.width = '100%';

            const prompt = createAiPromptInput({
                placeholder: 'Analyze this chart or preview support and resistance',
                files: false,
                onSubmit: async ({ text }) => {
                    conversation.append(createAiMessage({ from: 'user', content: text }).el);
                    const response = createAiResponse({ streaming: true });
                    const assistant = createAiMessage({ from: 'assistant', content: response.el });
                    conversation.append(assistant.el);
                    prompt.setStatus('submitted');

                    const chart = ctx.chart;
                    const context = captureVantageContext(chart, { bars: 500 });
                    const normalized = text.trim().toLowerCase();

                    if (/clear|remove/.test(normalized) && /drawing|vantage|support|resistance/.test(normalized)) {
                        drawingController.remove(chart);
                        response.append('Removed VANTAGE-owned drawing levels.');
                    } else if (/support|resistance|level/.test(normalized)) {
                        pendingPlan = buildSupportResistancePlan(context);
                        const responseText =
                            `Preview for **${context.market.symbol ?? 'unknown instrument'}** at **${context.market.timeframe ?? 'unknown timeframe'}**.\n\n` +
                            pendingPlan.levels.map((level) => `- ${level.kind}: ${level.price}`).join('\n') +
                            '\n\nApproval is required before any level is added.';
                        response.append(responseText);
                        const actions = document.createElement('div');
                        actions.append(
                            button('Apply preview', () => {
                                if (!pendingPlan) return;
                                const ids = drawingController.apply(chart, pendingPlan);
                                response.append(`\n\nApplied ${ids.length} VANTAGE-owned horizontal level(s).`);
                                pendingPlan = null;
                                actions.replaceChildren(button('Remove VANTAGE drawings', () => drawingController.remove(chart)));
                            }),
                        );
                        response.el.append(actions);
                    } else {
                        const result = analyzeVantageContext(context);
                        const evidence = result.evidence.map((item) => `- **${item.label}:** ${item.observed}`).join('\n');
                        const limitations = result.limitations.map((item) => `- ${item}`).join('\n');
                        response.append(
                            `## ${result.instrument} on ${result.timeframe}\n\n` +
                            `**Direction:** ${result.direction}\n\n${evidence}\n\n### Limitations\n${limitations}`,
                        );
                    }

                    response.setStreaming(false);
                    prompt.setStatus('ready');
                },
            });

            const drawingController = new VantageDrawingController();
            let pendingPlan = null as ReturnType<typeof buildSupportResistancePlan> | null;

            body.append(conversation.el, prompt.el);
            return {
                onChart() {
                    pendingPlan = null;
                },
            };
        },
    });
}
