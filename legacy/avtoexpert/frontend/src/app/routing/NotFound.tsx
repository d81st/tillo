import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

function NotFound() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md text-center">
        <CardContent className="pt-6">
          <div className="text-6xl mb-4">404</div>
          <h1 className="text-2xl font-bold text-foreground mb-2">Страница не найдена</h1>
          <p className="text-muted-foreground mb-6">
            Проверьте адрес или вернитесь к списку заключений.
          </p>
          <Button onClick={() => navigate('/')} className="w-full">
            На главную
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

export default NotFound;
