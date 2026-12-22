import { z } from "zod";
import { getTodayDateString, isCalendarDate, parseLocalDate } from "@/lib/utils";
import { currencyDecimals } from "@/lib/utils/format";

/**
 * Validation error structure
 */
export interface ValidationError {
  error: string;
  field?: string;
  message: string;
  value?: unknown;
}

/**
 * Convert decimal amount to integer cents/pence
 * AI speaks in the currency's main unit (42.50, or 1500 for yen), the database
 * stores hundredths of it (4250, 150000)
 *
 * @param amount - Amount in the currency's main unit (e.g., 42.50)
 * @param currency - The pot's currency; the amount may not have more decimals than it uses
 * @returns Integer cents/pence (e.g., 4250)
 */
export function validateAndConvertAmount(amount: number, currency: string = "GBP"): number {
  // Validation: must be positive
  if (amount <= 0) {
    throw new Error("Amount must be positive");
  }

  // Validation: no more decimal places than the currency uses (0 for yen)
  const decimals = (amount.toString().split(".")[1] || "").length;
  const allowed = currencyDecimals(currency);
  if (decimals > allowed) {
    throw new Error(
      allowed === 0
        ? `${currency} amounts must be whole numbers`
        : `Amount cannot have more than ${allowed} decimal places`
    );
  }

  // Convert to cents/pence (multiply by 100 and round)
  return Math.round(amount * 100);
}

/**
 * Convert integer cents/pence to decimal display format
 * Database stores integers (4250), UI displays decimals (42.50)
 *
 * @param amountInCents - Integer cents/pence (e.g., 4250)
 * @returns Decimal amount (e.g., 42.50)
 */
export function convertCentsToDecimal(amountInCents: number): number {
  return amountInCents / 100;
}

/**
 * Business rules: a date is a real day written YYYY-MM-DD, and not in the future
 */
export function validateDate(dateString: string): void {
  if (!isCalendarDate(dateString)) {
    // Said to both create and update. Leaving the date out of an update keeps the old
    // date, so the AI is told to send today's date itself, not to leave it out.
    const today = getTodayDateString();
    throw new Error(`Date must be a real day written YYYY-MM-DD. Today is ${today}: for today, send "${today}".`);
  }
  const date = parseLocalDate(dateString);
  const now = new Date();
  // Set now to start of day for fair comparison
  now.setHours(0, 0, 0, 0);

  if (date > now) {
    throw new Error("Transaction date cannot be in the future");
  }
}

/**
 * Business rule: category required for EXPENSE transactions
 */
export function validateCategoryForExpense(type: string, categoryId?: string): void {
  if (type === "EXPENSE" && !categoryId) {
    throw new Error("Category is required for EXPENSE transactions");
  }
}

/**
 * Transaction validation schema (for AI proposals)
 */
export const TransactionProposalSchema = z.object({
  type: z.enum(["EXPENSE"]).describe("Transaction type: EXPENSE (money out)"),
  amount: z.number().positive().describe("Amount in currency format (e.g., 42.50). Must be positive with max 2 decimals"),
  merchant: z.string().optional().describe("Merchant or vendor name"),
  description: z.string().min(1).describe("Description of the transaction"),
  categoryId: z.string().describe("Category ID for categorizing the expense"),
  memberId: z.string().optional().describe("ID of member who paid. Defaults to Kitty if not specified"),
  date: z.string().optional().describe("Transaction date (ISO YYYY-MM-DD). Defaults to today"),
});

/**
 * Category validation schema
 */
export const CategoryProposalSchema = z.object({
  name: z.string().min(1).describe("Category name (e.g., 'Groceries', 'Transport')"),
  icon: z.string().optional().describe("Optional emoji or icon identifier"),
  color: z.string().optional().describe("Optional hex color code (e.g., '#4CAF50')"),
});

/**
 * Validate transaction proposal and convert amount
 */
export function validateTransactionProposal(data: unknown, currency: string = "GBP"): {
  valid: boolean;
  errors?: ValidationError[];
  converted?: {
    type: string;
    amount: number; // in cents
    merchant?: string;
    description: string;
    categoryId?: string;
    memberId?: string;
    date?: string;
  };
} {
  try {
    // Schema validation
    const parsed = TransactionProposalSchema.parse(data);

    // Convert amount to cents
    const amountInCents = validateAndConvertAmount(parsed.amount, currency);

    // Business rule validations. On create an empty date means today, like no date.
    const date = parsed.date === "" ? undefined : parsed.date;
    if (date !== undefined) {
      validateDate(date);
    }
    validateCategoryForExpense(parsed.type, parsed.categoryId);

    return {
      valid: true,
      converted: {
        ...parsed,
        amount: amountInCents,
        date,
      },
    };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return {
        valid: false,
        errors: error.issues.map((e) => ({
          error: "SCHEMA_ERROR",
          field: e.path.join("."),
          message: e.message,
        })),
      };
    }

    return {
      valid: false,
      errors: [
        {
          error: "BUSINESS_RULE_VIOLATION",
          message: error instanceof Error ? error.message : "Validation failed",
        },
      ],
    };
  }
}

/**
 * Validate category proposal
 */
export function validateCategoryProposal(data: unknown): {
  valid: boolean;
  errors?: ValidationError[];
  converted?: {
    name: string;
    icon?: string;
    color?: string;
  };
} {
  try {
    const parsed = CategoryProposalSchema.parse(data);

    return {
      valid: true,
      converted: parsed,
    };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return {
        valid: false,
        errors: error.issues.map((e) => ({
          error: "SCHEMA_ERROR",
          field: e.path.join("."),
          message: e.message,
        })),
      };
    }

    return {
      valid: false,
      errors: [
        {
          error: "VALIDATION_ERROR",
          message: error instanceof Error ? error.message : "Validation failed",
        },
      ],
    };
  }
}
