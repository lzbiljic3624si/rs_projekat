import java.util.Locale;
import java.util.Scanner;

/**
 * Kalkulator — primer programa koji ČITA sa standardnog ulaza (Scanner).
 *
 * Pokrenite ga sa F5, pa odgovore kucajte u polje "stdin" na dnu panela Izlaz
 * i pritisnite Enter (isto kao u terminalu).
 *
 * Zanimljivost: Scanner podrazumevano koristi jezik sistema. Na srpskom
 * Windows-u decimalni separator je ZAREZ, pa bi unos "2.5" pukao sa
 * InputMismatchException. Zato eksplicitno biramo Locale.US (decimalna tačka).
 */
public class Kalkulator {

    public static void main(String[] args) {
        Scanner ulaz = new Scanner(System.in).useLocale(Locale.US);

        System.out.print("Prvi broj: ");
        double a = ulaz.nextDouble();
        System.out.print("Operacija (+ - * /): ");
        String operacija = ulaz.next();
        System.out.print("Drugi broj: ");
        double b = ulaz.nextDouble();

        // "switch" izraz (Java 14+) vraća vrednost; default grana baca izuzetak.
        double rezultat = switch (operacija) {
            case "+" -> a + b;
            case "-" -> a - b;
            case "*" -> a * b;
            case "/" -> a / b;
            default -> throw new IllegalArgumentException("Nepoznata operacija: " + operacija);
        };

        System.out.printf(Locale.US, "%.2f %s %.2f = %.2f%n", a, operacija, b, rezultat);
    }
}
