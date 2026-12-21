"""Cash payable after installment deductions and explicitly confirmed discounts."""
from decimal import Decimal
from typing import Protocol

# Stored amounts arrive as float, int or Decimal; None means not set.
Amount = float | int | Decimal | None


class DiscountTerms(Protocol):
    settled: Amount


class PayableReceipt(Protocol):
    gross_amount: Amount
    advance_deduction: Amount
    status: str


def payable(receipt: PayableReceipt) -> Decimal:
    base=Decimal(receipt.gross_amount or 0)-Decimal(receipt.advance_deduction or 0)
    terms: DiscountTerms | None=getattr(receipt,'discount_terms',None)
    discount=Decimal(terms.settled or 0) if terms and receipt.status=='Gebucht' else Decimal(0)
    return base-discount
