import { ArrowLeft, Eye, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppAlert } from '@/components/ui/app-alert';
import { Button } from '@/components/ui/button';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { notify } from '@/shared/notifications/notify';
import { useDraftAutosave } from '../hooks/useDraftAutosave';
import { useReportFinalize } from '../hooks/useReportFinalize';
import { useReportWizard } from '../hooks/useReportWizard';
import { useWizardStepSave } from '../hooks/useWizardStepSave';
import { normalizeReport } from '../lib/reportMapper';
import { missingBySection, SECTIONS } from '../lib/sections';
import { useDraftStatus } from '../model/draftAutosave';
import { usePhotosQuery, useReportSummaryQuery } from '../model/reportQueries';
import { useStepFeedback } from '../model/stepFeedback';
import { ReportSidePanel } from './ReportSidePanel';
import Wizard from './Wizard';
import WizardNavigation from './WizardNavigation';

const TOTAL_STEPS = 5;

/** «Сохранено в 14:32» / «Сохраняется…» рядом с названием раздела. */
function DraftStatusText() {
  const { status, savedAt, held } = useDraftStatus();
  if (status === 'idle' && !savedAt) return null;
  const time = savedAt?.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const text =
    status === 'pending' || status === 'saving'
      ? 'сохраняется…'
      : status === 'error'
        ? 'не удалось сохранить, проверьте интернет'
        : held > 0
          ? `сохранено в ${time}, кроме полей с ошибками`
          : `сохранено в ${time}`;
  return <span className={status === 'error' ? 'text-destructive' : undefined}> · {text}</span>;
}

function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [isValid, setIsValid] = useState(false);

  const [searchParams] = useSearchParams();
  const wizard = useReportWizard({
    id,
    initialStep: Number(searchParams.get('step')) || undefined,
  });
  const { currentStep, reportQuery } = wizard;

  // Формы шагов берут значения из store один раз, при монтировании. Store
  // заполняется эффектом после загрузки заключения, поэтому шаг показываем
  // только после этого, иначе открытый на шаге 1 мастер оставался пустым.
  const [hydrated, setHydrated] = useState(!id);
  const loaded = Boolean(reportQuery.data);
  useEffect(() => {
    if (loaded) setHydrated(true);
  }, [loaded]);

  // mutationError / resetErrors не используются: ошибки шаговых мутаций
  // отображаются глобальным toast'ом через axios-interceptor.
  // Inline `<AppAlert>` для transient-ошибки убран — он дублировал toast
  // и сдвигал layout. Persistent early-return AppAlert для случая "отчёт
  // не найден" сохранён ниже.
  const { handleSaveAndNext, handleGoToStep, isSaving } = useWizardStepSave({
    wizard,
    isValid,
  });

  // «Далее» на незаполненном шаге не молчит: форма покажет, что исправить.
  const showStepErrors = useStepFeedback((s) => s.requestShowErrors);

  // Разделы, ушедшие с ошибками, есть только в браузере: предупредить перед
  // закрытием вкладки; при уходе со страницы пометки сбрасываются.
  const unsavedSteps = useStepFeedback((s) => s.unsavedSteps);
  useEffect(() => {
    if (unsavedSteps.length === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsavedSteps.length]);
  useEffect(() => () => useStepFeedback.getState().clearUnsaved(), []);

  const currentReport = reportQuery.data ? normalizeReport(reportQuery.data) : undefined;
  const reportId = currentReport?.id ?? id;

  useDraftAutosave(id, currentStep);
  const summary = useReportSummaryQuery(reportId).data;
  const photosQuery = usePhotosQuery(reportId);

  const {
    isGenerating,
    generateError,
    generateSuccess,
    cooldownReason,
    cooldownSecondsLeft,
    handleFinalize,
  } = useReportFinalize({
    reportId,
  });

  if (reportQuery.isLoading || (loaded && !hydrated)) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="mt-4 text-muted-foreground">Загрузка заключения...</p>
      </div>
    );
  }

  if (reportQuery.isError && !reportQuery.data) {
    return (
      <AppAlert type="error" message={reportQuery.error?.message || 'Ошибка загрузки заключения'} />
    );
  }

  const section = SECTIONS.find((sec) => sec.step === currentStep);

  return (
    <div className="app-shell py-4 sm:py-8">
      <div className="mx-auto max-w-6xl px-3 sm:px-4">
        <div className="surface-card mb-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4 sm:mb-6 sm:p-5">
          <div className="min-w-0">
            <h1 className="brand-title truncate text-xl font-bold text-foreground sm:text-2xl">
              {currentReport?.report_number
                ? `Заключение № ${currentReport.report_number}`
                : 'Новое заключение'}
            </h1>
            <p className="page-subtitle mt-1 text-sm">
              Раздел {currentStep} из {TOTAL_STEPS}: {section?.title}
              {id && <DraftStatusText />}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {reportId && (
              <Button
                variant="outline"
                onClick={() =>
                  unsavedSteps.length > 0
                    ? notify.warning(
                        'Сначала исправьте ошибки в разделах с пометкой «не сохранено»',
                      )
                    : navigate(`/report/${reportId}/view`)
                }
              >
                <Eye />
                Просмотр
              </Button>
            )}
            {unsavedSteps.length > 0 ? (
              <ConfirmButton
                title="Выйти без сохранения?"
                description={`Не сохранены разделы: ${unsavedSteps
                  .map((n) => SECTIONS.find((sec) => sec.step === n)?.title)
                  .join(', ')}. В них есть ошибки; введённое там пропадёт.`}
                confirmLabel="Выйти"
                onConfirm={() => navigate('/')}
              >
                <Button variant="outline">
                  <ArrowLeft />К списку
                </Button>
              </ConfirmButton>
            ) : (
              <Button variant="outline" onClick={() => navigate('/')}>
                <ArrowLeft />К списку
              </Button>
            )}
          </div>
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-6">
          <Wizard
            currentStep={currentStep}
            onValidationChange={setIsValid}
            missingByStep={summary ? missingBySection(summary.missing) : null}
            photosCount={photosQuery.data?.length ?? 0}
            onSelectStep={handleGoToStep}
            step5Props={{
              onFinalize: handleFinalize,
              isGenerating,
              generateError,
              generateSuccess,
              cooldownReason,
              cooldownSecondsLeft,
            }}
            navigation={
              currentStep < TOTAL_STEPS ? (
                <WizardNavigation
                  onNext={isValid ? handleSaveAndNext : showStepErrors}
                  onPrevious={() => handleGoToStep(currentStep - 1)}
                  canGoNext
                  canGoPrevious={currentStep > 1}
                  isLastStep={false}
                  isSaving={isSaving}
                />
              ) : null
            }
          />
          <aside className="lg:sticky lg:top-20">
            <ReportSidePanel
              missing={summary?.missing ?? null}
              currentStep={currentStep}
              onGoTo={handleGoToStep}
            />
          </aside>
        </div>
      </div>
    </div>
  );
}

export default ReportPage;
