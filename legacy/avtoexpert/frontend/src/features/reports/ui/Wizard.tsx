import type { ReactNode } from 'react';
import type { CooldownReason } from '../hooks/useReportFinalize';
import { useStepFeedback } from '../model/stepFeedback';
import { SectionNav } from './SectionNav';
import Step1 from './Step1';
import Step2 from './Step2';
import Step3 from './Step3';
import Step4 from './Step4';
import Step5 from './Step5';

/**
 * Props consumed exclusively by Step5 (the finalize/generate step). They are
 * grouped so that steps 1–4 never receive them and the Step5 subtree is the
 * only consumer — passing them through Wizard does not re-render sibling steps,
 * since exactly one Step is mounted at a time.
 */
interface WizardStep5Props {
  onFinalize: () => Promise<void>;
  isGenerating: boolean;
  generateError: string | null;
  generateSuccess: boolean;
  cooldownReason: CooldownReason;
  cooldownSecondsLeft: number;
}

interface WizardProps {
  currentStep: number;
  /** Forwarded to the active Step so it can report its validity upward. */
  onValidationChange: (isValid: boolean) => void;
  /** Props required only by Step5. */
  step5Props: WizardStep5Props;
  /** Navigation footer (Previous/Next), rendered below the active Step. */
  navigation?: ReactNode;
  /** Незаполненные поля по шагам для оглавления; `null` — заключения ещё нет. */
  missingByStep: Record<number, string[]> | null;
  photosCount: number;
  /** Переход в раздел из оглавления. */
  onSelectStep: (step: number) => void;
}

function Wizard({
  currentStep,
  onValidationChange,
  step5Props,
  navigation,
  missingByStep,
  photosCount,
  onSelectStep,
}: WizardProps) {
  const unsavedSteps = useStepFeedback((s) => s.unsavedSteps);

  // Per-Step subtree rendering: select exactly one of Step1..Step5 for
  // the current step. Only the active Step is mounted, so editing a field in
  // the current Step cannot re-render the other Step subtrees — they are not
  // part of the React tree.
  let activeStep: ReactNode = null;
  if (currentStep === 1) {
    activeStep = <Step1 onValidationChange={onValidationChange} />;
  } else if (currentStep === 2) {
    activeStep = <Step2 onValidationChange={onValidationChange} />;
  } else if (currentStep === 3) {
    activeStep = <Step3 onValidationChange={onValidationChange} />;
  } else if (currentStep === 4) {
    activeStep = <Step4 onValidationChange={onValidationChange} />;
  } else if (currentStep === 5) {
    activeStep = (
      <Step5
        onValidationChange={onValidationChange}
        onFinalize={step5Props.onFinalize}
        isGenerating={step5Props.isGenerating}
        generateError={step5Props.generateError}
        generateSuccess={step5Props.generateSuccess}
        cooldownReason={step5Props.cooldownReason}
        cooldownSecondsLeft={step5Props.cooldownSecondsLeft}
      />
    );
  }

  return (
    <div className="min-w-0">
      <div className="surface-card mb-4 rounded-3xl p-2 sm:mb-6 sm:p-3">
        <SectionNav
          currentStep={currentStep}
          missingByStep={missingByStep}
          photosCount={photosCount}
          unsavedSteps={unsavedSteps}
          onSelect={onSelectStep}
        />
      </div>

      <div className="surface-card rounded-3xl p-4 sm:p-6 md:p-8">
        <div className="mb-6">{activeStep}</div>
        {navigation}
      </div>
    </div>
  );
}

export default Wizard;
